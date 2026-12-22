/**
 * Round 119 (22 Dec 2026): ONE-TIME test "can our own server read the public review pages?".
 * Reads robots.txt first and skips a page it forbids. Plain UrlFetchApp identity: no disguise, no retries, no way around a block (a block is the answer we want to know).
 * Result: tab "Reviews prueba" + the page HTML in Drive folder "Adventure Lab Ops – Reviews prueba" (to write the parsers). Nothing in the app reads this.
 */
const RV_TAB = 'Reviews prueba', RV_FOLDER = 'Adventure Lab Ops – Reviews prueba';
const RV_HEADERS = ['Leído', 'Sitio', 'Página', 'Dirección', 'robots.txt', 'HTTP', 'Tamaño', 'Bloqueo', 'Reviews (datos)', 'Con estrellas', 'Más reciente', 'Archivo', 'Nota'];
const RV_PAGES = [
  ['GetYourGuide', 'Group Catamaran', 'https://www.getyourguide.com/quintana-roo-l963/bacalar-small-group-sailing-tour-with-guide-t396658/'],
  ['GetYourGuide', 'Sunrise Paddleboard', 'https://www.getyourguide.com/bacalar-l95624/bacalar-sunrise-stand-up-paddleboard-a-unique-experience-t249302/'],
  ['Civitatis', 'Lagoon Boat Trip', 'https://www.civitatis.com/en/bacalar/lagoon-boat-trip/'],
  ['Civitatis', 'Lista de barcos', 'https://www.civitatis.com/mx/bacalar/paseos-barco/'],
  ['BoatBooker', 'Adventure Lab', 'https://boatbooker.com/es/profile/view/1470278'],
  ['Viator', 'Sunrise Paddleboard', 'https://www.viator.com/tours/Bacalar/Sunrise-SUP-Tour-Pirate-Route/d50524-71289P2'],
  ['Viator', 'Catamaran Sailing', 'https://www.viator.com/tours/Bacalar/Catamaran-Adventure-Navigate-the-Seven-Colors/d50524-71289P15']
];
/** Pure: does robots.txt let a generic robot (User-agent: *) read this path? Longest matching rule wins; Allow wins a tie. */
function rvRobotsOk_(txt, path) {
  let mine = false, inRules = true, best = -1, ok = true;
  String(txt || '').split(/\r?\n/).forEach(l => {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(l); if (!m) return;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (inRules) { mine = false; inRules = false; } if (v === '*') mine = true; return; }
    inRules = true;
    if (!mine || !v) return;
    const end = /\$$/.test(v), re = new RegExp('^' + v.replace(/\$$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + (end ? '$' : ''));
    if (re.test(path) && (v.length > best || (v.length === best && k === 'allow'))) { best = v.length; ok = k === 'allow'; }
  });
  return ok;
}
/** Pure: what a page gave us → {bloqueo, n, stars, last}. Reviews = schema.org Review objects in the page's JSON-LD. */
function rvInspect_(code, html) {
  html = String(html || '');
  const wall = /captcha-delivery|px-captcha|cf-chl|g-recaptcha|hcaptcha|Access Denied|Just a moment|unusual traffic/i.exec(html);
  const out = { bloqueo: code === 403 || code === 429 ? 'sí (' + code + ')' : (wall && html.length < 60000 ? 'sí (' + wall[0] + ')' : ''), n: 0, stars: 0, last: '' };
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if ([].concat(o['@type'] || []).indexOf('Review') >= 0) {
      out.n++;
      if (o.reviewRating && o.reviewRating.ratingValue !== undefined) out.stars++;
      const d = String(o.datePublished || '').slice(0, 10); if (d > out.last) out.last = d;
    }
    Object.keys(o).forEach(k => walk(o[k]));
  };
  const re = /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1])); } catch (e) {} }
  return out;
}
/** One time (script property MIG_R119_RV). The guard is set BEFORE reading, so a slow or failing site is never asked again. */
function reviewsPrueba20261222_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R119_RV') === '1') return { skipped: true };
  if (RUN_T0_ && Date.now() - RUN_T0_ > 40000) return { aplazado: true };
  props.setProperty('MIG_R119_RV', '1');
  const get = u => { try { const r = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true }); return { code: r.getResponseCode(), txt: r.getContentText() }; } catch (e) { return { code: 0, txt: '', err: String(e).slice(0, 300) }; } };
  const t0 = Date.now(), robots = {}, now = fmtDate_(new Date(), 'yyyy-MM-dd HH:mm'), rows = [];
  let folder = null;
  try { const it = DriveApp.getFoldersByName(RV_FOLDER); folder = it.hasNext() ? it.next() : DriveApp.createFolder(RV_FOLDER); } catch (e) {}
  RV_PAGES.forEach((p, i) => {
    const base = /^https:\/\/[^/]+/.exec(p[2])[0], path = p[2].slice(base.length);
    if (Date.now() - t0 > 100000) { rows.push([now, p[0], p[1], p[2], '', '', '', '', '', '', '', '', 'sin tiempo']); return; }
    if (!robots[base]) robots[base] = get(base + '/robots.txt');
    const rb = robots[base], rOk = rb.code === 200 ? rvRobotsOk_(rb.txt, path) : null, rTxt = rOk === null ? 'no se pudo leer (' + rb.code + ')' : rOk ? 'permite' : 'no permite';
    if (rOk === false) { rows.push([now, p[0], p[1], p[2], rTxt, '', '', '', '', '', '', '', 'no se leyó']); return; }
    const r = get(p[2]), x = rvInspect_(r.code, r.txt);
    let url = '', nota = r.err || '';
    try { if (folder && r.txt) url = folder.createFile((i + 1) + '_' + p[0] + '.html', r.txt, 'text/html').getUrl(); } catch (e) { nota += ' Drive: ' + String(e).slice(0, 100); }
    rows.push([now, p[0], p[1], p[2], rTxt, r.code, r.txt.length, x.bloqueo, x.n, x.stars, x.last, url, nota]);
  });
  const sh = sheet_(ss, RV_TAB, RV_HEADERS);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, RV_HEADERS.length).setValues(rows);
  return { rows: rows.length };
}

if (typeof module !== 'undefined') module.exports = Object.assign(module.exports || {}, { rvRobotsOk_, rvInspect_, reviewsPrueba20261222_, RV_HEADERS, RV_PAGES });
