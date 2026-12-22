/**
 * FH lector — separate, READ-ONLY FareHarbor reader for the Adventure Lab ops app.
 * Standalone Apps Script project (NOT the ops project). Owner: Omri.
 *
 * Script Properties (typed by Omri in the editor, never in chat / code / sheet):
 *   FH_USER, FH_PASS   dashboard user "Ops app lector" (Group "Ops app – lectura", view-only)
 *   FH_COMPANY         'thegaiaexperience'
 *   READER_KEY         long random secret shared with the ops app
 *   FH_COOKIE          (optional) session cookie, filled by the login; can be pasted by hand as a fallback
 *   FH_BASE            (optional) API base, default https://fareharbor.com/api/v1/companies/<company>/
 *
 * Only GET requests to the paths in READ_PATHS are ever sent. Nothing can create, edit or cancel.
 */
var READ_PATHS = [
  /^manifest\/v2\/availabilities\/date\/\d{4}-\d{2}-\d{2}\/$/,
  /^availabilities\/\d+\/$/,
  /^bookings\/\d+\/$/,
  /^bookings\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\/$/, // one booking by uuid (read-only)
  /^availabilities\/-?\d+\/bookings\/$/, // all bookings of one availability, with custom fields (read-only)
  /^items\/\d+\/$/,
  /^items\/\d+\/availabilities\/-?\d+\/crew-members\/$/ // crew of one availability (read-only list)
];
var ACTION_WORDS = /(cancel|refund|delete|update|create|edit|rebook|checkin\/set|send|pay|void|merge|move)/i;

/** Pure: is this a path we allow? (exact whitelist + action words refused) */
function pathOk_(path) {
  var p = String(path || '');
  if (!p || p.length > 120 || ACTION_WORDS.test(p) || /\.\.|\?|#|^\//.test(p)) return false;
  return READ_PATHS.some(function (re) { return re.test(p); });
}
function props_() { return PropertiesService.getScriptProperties(); }
function base_() {
  var pr = props_(), b = pr.getProperty('FH_BASE');
  return b || ('https://fareharbor.com/api/v1/companies/' + (pr.getProperty('FH_COMPANY') || 'thegaiaexperience') + '/');
}
function log_(what, status, info) {
  try { Logger.log(what + ' · ' + status + ' · ' + String(info || '').slice(0, 300)); } catch (e) {}
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet() || null; if (!ss) return;
    var sh = ss.getSheetByName('Log') || ss.insertSheet('Log');
    if (sh.getLastRow() === 0) sh.appendRow(['Fecha', 'Qué', 'Estado', 'Info']);
    sh.appendRow([new Date(), String(what).slice(0, 120), status, String(info || '').slice(0, 300)]);
  } catch (e) {}
}
/** Cookies from a response → "a=1; b=2" (keeps the previous ones, newer wins) */
function mergeCookies_(prev, resp) {
  var jar = {};
  String(prev || '').split(/;\s*/).forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1); });
  var h = resp && resp.getAllHeaders ? resp.getAllHeaders() : {}, sc = h['Set-Cookie'] || h['set-cookie'] || [];
  (Array.isArray(sc) ? sc : [sc]).forEach(function (c) { var kv = String(c).split(';')[0], i = kv.indexOf('='); if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1); });
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
}
function cookieVal_(cookie, name) { var m = String(cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)')); return m ? m[1] : ''; }

/**
 * Login with FH_USER / FH_PASS. FIRST VERSION: the exact dashboard login flow is not confirmed yet;
 * probarLogin() logs each step (status codes only, never the password or cookies) so it can be adjusted.
 */
function login_() {
  var pr = props_(), user = pr.getProperty('FH_USER'), pass = pr.getProperty('FH_PASS');
  if (!user || !pass) throw new Error('Faltan FH_USER / FH_PASS en Script Properties');
  var r1 = UrlFetchApp.fetch('https://fareharbor.com/login/', { muteHttpExceptions: true, followRedirects: false });
  var jar = mergeCookies_('', r1);
  log_('login: página', r1.getResponseCode(), 'csrf ' + (cookieVal_(jar, 'csrftoken') ? 'sí' : 'no'));
  var r2 = UrlFetchApp.fetch('https://fareharbor.com/api/v1/login/', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
    headers: { Cookie: jar, 'X-CSRFToken': cookieVal_(jar, 'csrftoken'), Referer: 'https://fareharbor.com/login/' },
    payload: JSON.stringify({ shortname: pr.getProperty('FH_COMPANY') || 'thegaiaexperience', username: user, password: pass, remember_device: true })
  });
  jar = mergeCookies_(jar, r2);
  var code = r2.getResponseCode(), body = r2.getContentText().slice(0, 400).replace(/\s+/g, ' ');
  // the response never contains the password; log it so the real login flow can be seen
  log_('login: envío', code, code < 300 ? 'ok' : 'respuesta: ' + body); // success body (user / company data) is not logged
  var dosPasos = dosPasos_(r2.getContentText());
  if (code >= 300) throw new Error(dosPasos ? 'FareHarbor pide un código (2FA): renovar a mano' : 'Login rechazado (' + code + '): ver la respuesta en el log');
  pr.setProperty('FH_COOKIE', jar);
  return jar;
}

/** Pure: does the login answer ask for a verification code? Only when otp_code / mfa_channel carry an error or a flag says so (the field NAMES alone are always present). */
function dosPasos_(txt) {
  var j; try { j = JSON.parse(String(txt || '')); } catch (e) { return /two.?factor|verification code|one.?time (pass)?code/i.test(String(txt || '')); }
  var f = (j && j.login_form) || {};
  var has = function (a) { return Array.isArray(a) && a.length > 0; };
  return has(f.otp_code) || has(f.mfa_channel) || !!(j && (j.mfa_required || j.otp_required || j.requires_mfa || j.two_factor_required));
}
/** One GET to an allowed path. Retries the login once on 401/403. */
function leer_(path) {
  if (!pathOk_(path)) throw new Error('Ruta no permitida: ' + path);
  var pr = props_(), cookie = pr.getProperty('FH_COOKIE') || login_();
  for (var intento = 0; intento < 2; intento++) {
    var r = UrlFetchApp.fetch(base_() + path, { method: 'get', muteHttpExceptions: true, followRedirects: false,
      headers: { Cookie: cookie, Accept: 'application/json', 'X-CSRFToken': cookieVal_(cookie, 'csrftoken') } });
    var c = r.getResponseCode();
    if (c === 401 || c === 403 || (c >= 300 && c < 400)) { if (intento === 0) { cookie = login_(); continue; } }
    log_('GET ' + path, c, '');
    if (c !== 200) throw new Error('FareHarbor respondió ' + c);
    return JSON.parse(r.getContentText());
  }
}

/** Web endpoint for the ops app: POST {key, path} → {ok, data} | {ok:false, error}. GET returns nothing useful. */
function doPost(e) {
  var out;
  try {
    var b = JSON.parse((e && e.postData && e.postData.contents) || '{}'), key = props_().getProperty('READER_KEY');
    if (!key || b.key !== key) out = { ok: false, error: 'No autorizado' };
    else out = { ok: true, data: leer_(String(b.path || '')) };
  } catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return ContentService.createTextOutput('{"ok":true,"lector":"FH"}').setMimeType(ContentService.MimeType.JSON); }

/** Run from the editor: tests the login only (see the Log sheet / Execution log). */
function probarLogin() { props_().deleteProperty('FH_COOKIE'); login_(); Logger.log('Login OK'); }
/** Run from the editor: reads today's manifest and logs a short summary (no personal data). */
function probarManifest() {
  var hoy = Utilities.formatDate(new Date(), 'America/Cancun', 'yyyy-MM-dd');
  var d = leer_('manifest/v2/availabilities/date/' + hoy + '/'), bks = (d && d.bookings) || [];
  var ci = 0, cust = 0, conRec = 0;
  bks.forEach(function (b) { (b.customers || []).forEach(function (c) { cust++; if (c.checkin_status) ci++; }); if ((b.resource_uses || []).length) conRec++; });
  var txt = hoy + ': ' + bks.length + ' reservas · ' + cust + ' clientes · ' + ci + ' con estado de check-in · ' + conRec + ' con recursos';
  log_('prueba manifest', 200, txt); Logger.log(txt);
}

if (typeof module !== 'undefined') module.exports = { dosPasos_: dosPasos_, pathOk_: pathOk_, mergeCookies_: mergeCookies_, cookieVal_: cookieVal_ };
