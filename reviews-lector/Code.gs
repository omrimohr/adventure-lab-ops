/**
 * Reviews lector (Round 136): separate Apps Script project, NOT part of the ops app.
 * Reads (gmail.readonly) the review notification mails of Viator, GetYourGuide and Google Business Profile
 * and appends one row per review to tab "Reviews correo" of the ops DB sheet. The ops app processes them.
 * It never sends, labels, archives or deletes mail. The owner runs instalar() once.
 */
var RL_SHEET_ID = '1vGIHEjNBJpi1obFR32fj79cTEUT4lLJg2kYtHsYWwow';
var RL_TAB = 'Reviews correo';
var RL_HEADERS = ['Mensaje ID', 'N', 'Recibido', 'Sitio', 'Tour', 'Título', 'Estrellas', 'Autor', 'Texto', 'Ref', 'Procesado'];
var RL_FROM = {
  'unp_transactional@t1.viator.com': 'viator',
  'do-not-reply@notification.getyourguide.com': 'gyg',
  'businessprofile-noreply@google.com': 'google'
};
var RL_QUERY = '(from:unp_transactional@t1.viator.com OR from:do-not-reply@notification.getyourguide.com OR from:businessprofile-noreply@google.com)';
var RL_BUDGET_MS = 240000;
var RL_SKIP_MAX = 300; // ids of mails that are not reviews (kept so they are not opened again every hour)

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'leerCorreos') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('leerCorreos').timeBased().everyHours(1).create();
  leerCorreos();
}

/** Pure: true from 23:00 to 06:00 Cancún (UTC-5, no DST). */
function rlNoche_(ms) { var h = new Date(ms - 5 * 3600000).getUTCHours(); return h >= 23 || h < 6; }
/** Pure: 'yyyy-MM-dd HH:mm' Cancún */
function rlFecha_(ms) { return new Date(ms - 5 * 3600000).toISOString().slice(0, 16).replace('T', ' '); }
/** Pure: the address of a From header ('Name <a@b>' or 'a@b'), lower case */
function rlFrom_(v) { var s = String(v || ''), m = s.match(/<([^<>]*)>\s*$/); return (m ? m[1] : s).trim().toLowerCase(); }
/** Pure: a cell value that can never be read as a formula */
function rlSafe_(v) { var s = String(v === null || v === undefined ? '' : v).slice(0, 5000); return /^[=+\-@']/.test(s) ? "'" + s : s; }

var RL_ENT_ = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', zwnj: '', iexcl: '¡', iquest: '¿', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', uuml: 'ü', ntilde: 'ñ',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', agrave: 'à', egrave: 'è', igrave: 'ì', ograve: 'ò', ugrave: 'ù', acirc: 'â', ecirc: 'ê', icirc: 'î', ocirc: 'ô', ucirc: 'û',
  auml: 'ä', euml: 'ë', iuml: 'ï', ouml: 'ö', ccedil: 'ç', atilde: 'ã', otilde: 'õ', szlig: 'ß', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', copy: '©' };
function rlEnt_(s) {
  return String(s || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (all, e) {
    if (e[0] === '#') { var n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all; }
    return Object.prototype.hasOwnProperty.call(RL_ENT_, e) ? RL_ENT_[e] : all;
  });
}
/** Pure: HTML fragment → one line of text */
function rlText_(h) {
  return rlEnt_(String(h || '').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|div|td|tr|li|h\d)>/gi, ' ').replace(/<[^>]*>/g, ''))
    .replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

/** Pure: Viator "you have N new reviews" mail → [{sitio 'TA'|'VI', tour, titulo, estrellas, autor '', texto '', ref ''}]. A tour heading can be followed by several reviews. */
function parseViator(html) {
  var h = String(html || '').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  var re = /<td\b([^>]*)>([^<]*)/gi, m, toks = [];
  while ((m = re.exec(h))) {
    var t = rlText_(m[2]); if (!t) continue;
    var c = m[1].match(/class="([^"]*)"/i);
    toks.push({ c: ' ' + (c ? c[1] : '') + ' ', t: t });
  }
  var out = [], tour = '';
  for (var i = 0; i < toks.length; i++) {
    var k = toks[i];
    if (k.c.indexOf(' h2 ') >= 0 && !/^(activity report|review management)$/i.test(k.t)) { tour = k.t; continue; }
    var s = k.t.match(/^(tripadvisor|viator) review$/i); if (!s) continue;
    var prev = toks[i - 1], title = prev && prev.c.indexOf(' body ') >= 0 && prev.c.indexOf('secondary_text') < 0 ? prev.t : '';
    var n = toks[i + 1] && toks[i + 1].t.match(/^([1-5])(\.0)?$/);
    out.push({ sitio: /^trip/i.test(s[1]) ? 'TA' : 'VI', tour: tour, titulo: title, estrellas: n ? n[1] : '', autor: '', texto: '', ref: '' });
  }
  return out;
}

/** Pure: GetYourGuide "new review" mail → [one review] or [] */
function parseGyg(subject, html) {
  var subj = String(subject || ''); if (!/new review on GetYourGuide/i.test(subj)) return [];
  var ref = (subj.match(/\((\d{5,})\)\s*$/) || [])[1] || '';
  var h = String(html || '');
  var all = rlText_(h);
  var i = all.search(/new review for your product/i); if (i < 0) return [];
  var strong = h.match(/new review for your product\s*<strong[^>]*>([\s\S]*?)<\/strong>/i);
  var rest = all.slice(i).replace(/^new review for your product\s*/i, ''), tour = strong ? rlText_(strong[1]) : '';
  if (tour && rest.indexOf(tour) === 0) rest = rest.slice(tour.length).replace(/^\s*\./, '');
  else { var d = rest.indexOf('.'); if (!tour) tour = d >= 0 ? rest.slice(0, d) : rest; rest = d >= 0 ? rest.slice(d + 1) : ''; }
  var end = rest.search(/Reply to review|Explore your customer ratings|Best regards/i);
  var texto = (end >= 0 ? rest.slice(0, end) : '').trim();
  var st = (h.match(/alt="\s*([1-5])(?:\.0)?\s*stars?[^"]*"/i) || [])[1] || '';
  if (/unfavou?rable/i.test(texto) || /reply recommended/i.test(subj)) { if (/unfavou?rable/i.test(texto)) texto = ''; if (!st || Number(st) > 2) st = '1-2'; }
  return [{ sitio: 'GY', tour: tour, titulo: '', estrellas: st, autor: '', texto: texto, ref: ref }];
}

/** Pure: Google Business Profile mail (plain body) → [one review] | [{titulo 'varias'}] | [] (photo mails and others) */
function parseGoogle(subject, plain) {
  var subj = String(subject || ''), body = String(plain || '').replace(/\r/g, '');
  var multi = (subj + '\n' + body).match(/(?:you(?:'|’)?(?:ve)? got|you have)\s+(\d+)\s+new reviews/i) || subj.match(/\b(\d+)\s+new reviews\b/i);
  if (multi && Number(multi[1]) > 1) return [{ sitio: 'GO', tour: '', titulo: 'varias', estrellas: '', autor: '', texto: '', ref: '' }];
  var left = subj.match(/^(.+?) left a review for /i), star = body.match(/new ([1-5])-star review/i);
  if (!left && !star) return [];
  var ref = (body.match(/business\.google\.com\/n\/[^\s>]*?\/reviews\/([A-Za-z0-9_\-]+)/) || [])[1] || '';
  var lines = body.split('\n').map(function (x) { return x.trim(); }), autor = left ? left[1].trim() : '', texto = '';
  var i = -1;
  for (var k = 0; k < lines.length; k++) if (/^Read review\b/i.test(lines[k])) { i = k; break; }
  if (i >= 0) {
    // the URL may wrap over several lines: skip until the closing ">"
    while (i < lines.length - 1 && lines[i].indexOf('<') >= 0 && lines[i].indexOf('>') < 0) i++;
    var j = i + 1;
    while (j < lines.length && (!lines[j] || /^<?https?:\S+>?$/.test(lines[j]))) j++;
    var bloque = [];
    while (j < lines.length && !/^Reply to review\b/i.test(lines[j])) bloque.push(lines[j++]);
    if (j < lines.length && bloque.length) { // without the closing link we cannot tell where the review ends
      if (!autor) autor = bloque[0];
      texto = bloque.slice(1).join(' ').replace(/\s+/g, ' ').trim();
    }
  }
  return [{ sitio: 'GO', tour: '', titulo: '', estrellas: star ? star[1] : '', autor: autor, texto: texto, ref: ref }];
}

/** Body of a mime type inside a Gmail API payload */
function rlBody_(part, mime) {
  if (!part) return '';
  if (part.mimeType === mime && part.body && part.body.data) {
    var d = part.body.data; // the advanced service gives bytes; a string is base64url
    var bytes = typeof d === 'string' ? Utilities.base64DecodeWebSafe(d) : d;
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  }
  var ps = part.parts || [];
  for (var i = 0; i < ps.length; i++) { var t = rlBody_(ps[i], mime); if (t) return t; }
  return '';
}

/** Gmail message (format full) → rows of the tab (without Procesado) */
function rlFilas_(msg) {
  var hs = {};
  ((msg.payload && msg.payload.headers) || []).forEach(function (h) { hs[String(h.name).toLowerCase()] = h.value; });
  var kind = RL_FROM[rlFrom_(hs.from)]; if (!kind) return [];
  var subj = hs.subject || '', list = [];
  if (kind === 'viator') list = parseViator(rlBody_(msg.payload, 'text/html'));
  else if (kind === 'gyg') list = parseGyg(subj, rlBody_(msg.payload, 'text/html'));
  else list = parseGoogle(subj, rlBody_(msg.payload, 'text/plain'));
  var when = rlFecha_(Number(msg.internalDate) || Date.now());
  return list.map(function (r, i) { return [msg.id, i + 1, when, r.sitio, rlSafe_(r.tour), rlSafe_(r.titulo), r.estrellas, rlSafe_(r.autor), rlSafe_(r.texto), rlSafe_(r.ref), '']; });
}

function leerCorreos() {
  var t0 = Date.now();
  if (rlNoche_(t0)) return { noche: true };
  var ss = null;
  try {
    ss = SpreadsheetApp.openById(RL_SHEET_ID);
    var sh = ss.getSheetByName(RL_TAB);
    if (!sh) { sh = ss.insertSheet(RL_TAB); sh.appendRow(RL_HEADERS); sh.setFrozenRows(1); }
    var n = sh.getLastRow() - 1, rows = n > 0 ? sh.getRange(2, 1, n, RL_HEADERS.length).getValues() : [];
    var ids = {}, refs = {};
    rows.forEach(function (r) { ids[String(r[0])] = true; if (String(r[9])) refs[String(r[3]) + '|' + String(r[9])] = true; });
    var props = PropertiesService.getScriptProperties(), skip = [];
    try { skip = JSON.parse(props.getProperty('RL_SKIP') || '[]'); } catch (e) {}
    skip.forEach(function (id) { ids[id] = true; });
    var q = RL_QUERY + ' newer_than:' + (rows.length ? '10d' : '40d');
    var found = [], token = null;
    for (var p = 0; p < 6; p++) {
      var res = Gmail.Users.Messages.list('me', token ? { q: q, maxResults: 100, pageToken: token } : { q: q, maxResults: 100 });
      (res.messages || []).forEach(function (m) { found.push(m.id); });
      token = res.nextPageToken; if (!token) break;
    }
    var added = 0, skipped = false;
    // oldest first: if the time runs out, the next run continues where this one stopped
    for (var i = found.length - 1; i >= 0; i--) {
      if (ids[found[i]]) continue;
      if (Date.now() - t0 > RL_BUDGET_MS) break;
      var filas = rlFilas_(Gmail.Users.Messages.get('me', found[i], { format: 'full' }));
      if (!filas.length) { skip.push(found[i]); skipped = true; continue; }
      var nuevas = filas.filter(function (f) { // the same Google / GYG review can be mailed to two inboxes
        var ref = String(f[9]).replace(/^'/, ''); if (!ref) return true;
        var k = f[3] + '|' + ref; if (refs[k]) return false; refs[k] = true; return true;
      });
      if (!nuevas.length) { skip.push(found[i]); skipped = true; continue; }
      var from = sh.getLastRow() + 1;
      [3, 7, 10].forEach(function (c) { sh.getRange(from, c, nuevas.length, 1).setNumberFormat('@'); });
      sh.getRange(from, 1, nuevas.length, RL_HEADERS.length).setValues(nuevas);
      added += nuevas.length;
    }
    if (skipped) props.setProperty('RL_SKIP', JSON.stringify(skip.slice(-RL_SKIP_MAX)));
    return { ok: true, added: added };
  } catch (e) {
    console.error(String(e && e.message || e));
    try {
      var es = (ss || SpreadsheetApp.openById(RL_SHEET_ID)).getSheetByName('Errores');
      if (es) es.appendRow([new Date(), 'Reviews lector', String(e && e.message || e).slice(0, 300), '']);
    } catch (e2) {}
    return { ok: false };
  }
}

if (typeof module !== 'undefined') module.exports = { parseViator: parseViator, parseGyg: parseGyg, parseGoogle: parseGoogle, rlFilas_: rlFilas_, rlNoche_: rlNoche_, rlFecha_: rlFecha_, rlFrom_: rlFrom_, rlSafe_: rlSafe_ };
