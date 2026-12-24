/**
 * Round 136: Reviews. Sources: tab "Reviews correo" (written by the separate read-only mail reader, folder reviews-lector/), Apify for the texts the e-mails cut (TripAdvisor, Google),
 * and a one-time history file. Who is mentioned and which departure it was are computed here (pure rules); a person's correction ("Corregido por") is never overwritten.
 * Tabs "Reviews" and "Reviews apodos" are never cleared by rebuilds. Everything that writes bumps DATA_VER and refreshes the small summaries RVW_AVISOS / RVW_MES read by getData.
 */
const RVW_TAB = 'Reviews', RVW_APO_TAB = 'Reviews apodos', RVW_CORREO_TAB = 'Reviews correo';
const RVW_HEADERS = ['ID', 'Sitio', 'Ref', 'Fecha', 'Estrellas', 'Autor', 'Título', 'Texto', 'Tour (sitio)', 'Fecha tour (sitio)', 'Personas', 'Dudas', 'Cuenta', 'Tour av', 'Tour cómo', 'Posibles', 'Corregido por', 'Corregido', 'Origen', 'Creado', 'ID cliente'];
const RVW_APO_HEADERS = ['Apodo', 'Persona', 'Por', 'Fecha'];
const RVW_SITIOS = { TA: 'TripAdvisor', GY: 'GetYourGuide', GO: 'Google', VI: 'Viator', IN: 'Interna' }; // IN (round 139) = ours: written by the team or by the guest on docs/opinion/; never paid
const RVW_LINK_TAB = 'Reviews link', RVW_LINK_HEADERS = ['Recibido', 'Estrellas', 'Texto', 'Tour', 'Nombre', 'Idioma', 'ID cliente', 'Procesado'];
const RVW_TXT_COLS_ = [3, 4, 5, 6, 7, 8, 9, 10, 14, 18, 20]; // 1-based columns kept as plain text (refs, dates, stars, pks; round 139: also what people write: "10/10" or "2:30 pm" must not become a date)
const RVW_HIS_FILE = 'reviews_historia_20261223.json.gz';
const RVW_TOUR_DESDE = '2026-11-20'; // history: departures are matched only from here (older ones are not in the app)

// Staff nicknames (first seed of "Reviews apodos"). Misspellings that must be asked are NOT here (RVW_PREGUNTAR).
const RVW_SEED_ = [
  ['Mariano Javier Cuevas Suárez', 'mariano marino marian'], ['Jesús Hernández', 'jesus'], ['Ignacio Gomez', 'igna ignacio icna ijna nacho'],
  ['Giuseppe corral Ramírez', 'giuseppe guiseppe guisepe guisseppe giueseppe'], ['Luis Navarro', 'luis uis'], ['Victoria Gerlero', 'vicky viki vicki victoria'],
  ['Armando Jiménez Rincón', 'armando'], ['Abraham castillo buenfil', 'abraham abram'], ['Ashly Lopez', 'ashley asly ashly'], ['Daniel Chuc', 'daniel dani dany'],
  ['Gladys', 'gladys'], ['Donovan Espinosa', 'donovan'], ['Edder Martínez', 'edder ed'], ['David', 'david'], ['Willy', 'willy']
];
const RVW_PREGUNTAR = { hernando: 'armando', hermando: 'armando', hermano: 'armando', inga: 'ignacio', marianus: 'mariano', mariona: 'mariano', lewis: 'luis' };
const RVW_SOLO_MAYUS_ = { hermano: 1, inga: 1 }; // real words too: asked only when written like a name
// Words that look like a nickname but are not one (kept short on purpose: a wrong question is cheap, a wrong person is not)
const RVW_STOP_ = ('maria marie mario marina marinos marine mariana marion marisa marta martha martin marco marcos marcia marvin luisa lucia lucas louis lewis daniela daniele dania danke dando cuando ' +
  'abrazo abrazos nachos early under dandy amanda armada armado vista visit victory abroad amazing awesome great bacalar lagoon laguna sunrise paddle capitan captain ' +
  'gracias thanks merci danke excelente excellent increible incredible hermosa hermoso bonito manana island viator google tripadvisor adventure davis david daily diana edgar ' +
  'gladly glad willing william would abril marzo mayor menor tiene somos fuimos estuvo nuestro muchas muchos matias mathias matthias mattias mattia matia victor viktor caring making magico historia lastly miriam marisol marita marias mayan camino germany germans jazmin jasmine').split(' ');

// Never a person after "with / gracias / and" (places and common words)
const RVW_OTRO_ = ['louise', 'luise', 'danielle', 'daniele', 'maryan']; // sound the same but are usually somebody else: always asked
const RVW_NO_ = 'bacalar lagoon laguna mexico yucatan google viator tripadvisor adventure captain capitan guide guia great amazing everything todo todos the they their this that dios merry maria marie martha diana'.split(' ');

// ---------------- pure helpers ----------------
function rvNorm_(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, ' ').trim(); }
function rvToks_(s) { const n = rvNorm_(s); return n ? n.split(' ') : []; }
/** Levenshtein distance, stopping at max+1 */
function rvDist_(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = []; for (let j = 0; j <= b.length; j++) prev.push(j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let min = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < min) min = cur[j]; }
    if (min > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
/** Round 143: how a name sounds (es / en / fr), so any spelling of a crew name is recognised: Louis = Luis, Hesus = Jesus, Yuseppe = Giuseppe, Danny = Dani */
function rvSuena_(w) {
  let t = rvNorm_(w).replace(/ /g, ''); if (!t) return '';
  t = t.replace(/ph/g, 'f').replace(/sch|sh/g, 's').replace(/ch/g, 'C').replace(/^(gi|gu?i)(?=[aeou])/, 'i').replace(/^y(?=e)/, 'h').replace(/^y(?=[aou])/, 'i').replace(/^[jx](?=[aeiou])/, 'h').replace(/^g(?=[ei])/, 'h')
    .replace(/ck|qu|q/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/[zx]/g, 's').replace(/v|w(?=[aeiou])/g, 'b').replace(/ou|oo/g, 'u').replace(/ee|ea|ie$|ey$|y/g, 'i').replace(/n(?=[bp])/g, 'm')
    .replace(/(.)\1+/g, '$1').replace(/h/g, '');
  return t.length > 4 ? t.replace(/e$/, '') : t;
}
/** Seed rows [nickname, person]: the full crew name when it exists (accents / case ignored), else the seed text */
function rvSeedApodos_(crewNames) {
  const out = [];
  RVW_SEED_.forEach(([full, keys]) => {
    let p = (crewNames || []).find(n => rvNorm_(n) === rvNorm_(full));
    if (!p && full === 'Gladys') p = (crewNames || []).find(n => rvToks_(n).indexOf('gladys') >= 0);
    keys.split(' ').forEach(k => out.push([k, p || full]));
  });
  return out;
}
function rvApodoMap_(rows) { const m = {}; (rows || []).forEach(r => { const k = rvNorm_(r[0]); if (k) m[k] = String(r[1] || '').trim(); }); return m; }
/** The person a nickname means, given who worked: a first name shared by two people goes to the one who was on the tour */
function rvResolver_(tok, persona, crewNames, equipoTour) {
  const primero = rvToks_(persona)[0], con = (crewNames || []).filter(n => rvToks_(n)[0] === primero); // "Igna" and "Ignacio" both mean the first name Ignacio
  if (con.length < 2 || !equipoTour || !equipoTour.length) return persona;
  const on = con.filter(n => equipoTour.indexOf(n) >= 0);
  return on.length === 1 ? on[0] : persona;
}
/** → {personas: [full names], dudas: [{palabra, sugerido}]} */
function rvPersonas_(texto, apodos, crewNames, equipoTour, cerca, autor) {
  // cerca = crew who worked in the days before the review; autor = who wrote it (their own name is never taken for a crew member's)
  const yo = rvToks_(autor), ahi = p => (cerca || []).indexOf(p) >= 0 || (equipoTour || []).indexOf(p) >= 0;
  const orig = String(texto || '').split(/[^A-Za-zÀ-ÖØ-öø-ÿ]+/).filter(Boolean);
  const toks = orig.map(rvNorm_), personas = [], dudas = [], hechas = {};
  const add = p => { if (p && p !== '-' && personas.indexOf(p) < 0) personas.push(p); };
  const targets = Object.keys(apodos || {}).filter(k => k.length >= 5 && apodos[k] !== '-');
  const suenan = {}; Object.keys(apodos || {}).forEach(k => { if (k.length >= 4 && apodos[k] !== '-') { const z = rvSuena_(k); if (z.length >= 3 && !suenan[z]) suenan[z] = apodos[k]; } });
  toks.forEach((t, i) => {
    if (!t) return;
    if (apodos[t] !== undefined) {
      if (apodos[t] === '-') return;
      // "Ignacio Arceo": the surname written after the name decides
      const sig = toks[i + 1], ap = sig && (crewNames || []).find(n => { const x = rvToks_(n); return x[0] === t && x.indexOf(sig, 1) > 0; });
      add(ap || rvResolver_(t, apodos[t], crewNames, equipoTour));
      return;
    }
    if (hechas[t]) return;
    const mayus = orig[i][0] !== orig[i][0].toLowerCase();
    const tras = ['thanks', 'gracias', 'con', 'with', 'and', 'y'].indexOf(toks[i - 1]) >= 0 || (toks[i - 1] === 'to' && toks[i - 2] === 'thanks');
    let sug = '';
    // round 143: same sound = the person: counted when they worked those days, asked otherwise
    if (t.length >= 4 && mayus && yo.indexOf(t) < 0) {
      const p = suenan[rvSuena_(t)];
      if (p) { const q = rvResolver_(rvToks_(p)[0], p, crewNames, equipoTour); hechas[t] = 1; if (ahi(q) && RVW_OTRO_.indexOf(t) < 0) add(q); else dudas.push({ palabra: orig[i], sugerido: q }); return; }
    }
    if (RVW_PREGUNTAR[t] && (!RVW_SOLO_MAYUS_[t] || (mayus && i > 0))) sug = apodos[RVW_PREGUNTAR[t]] || '';
    else if (t.length >= 5 && (mayus || tras) && RVW_STOP_.indexOf(t) < 0) {
      const max = t.length === 5 ? 1 : 2; let best = max + 1;
      targets.forEach(k => { if (k[0] !== t[0] && t.length < 6) return; const d = rvDist_(t, k, max); if (d < best) { best = d; sug = apodos[k]; } });
    }
    // round 143: written like a name, after "with / gracias / and…", and close to someone who worked those days → ask
    if (!sug && t.length >= 4 && mayus && tras && yo.indexOf(t) < 0 && RVW_NO_.indexOf(t) < 0) {
      const z = rvSuena_(t), max = z.length >= 7 ? 2 : 1; let best = max + 1;
      Object.keys(suenan).forEach(k => { if (!ahi(suenan[k]) || k[0] !== z[0]) return; const d = rvDist_(z, k, max); if (d < best) { best = d; sug = suenan[k]; } });
    }
    if (sug && sug !== '-') { hechas[t] = 1; dudas.push({ palabra: orig[i], sugerido: sug }); }
  });
  return { personas: personas, dudas: dudas.filter(d => personas.indexOf(d.sugerido) < 0) };
}
/** Guest name on a booking against the review's author: first name equal + last initial / surname */
function rvNombre_(autor, huesped) {
  const a = rvToks_(autor), b = rvToks_(huesped);
  if (a.length < 2 || !b.length || a[0].length < 3) return false;
  if (a[0] !== b[0]) return false;
  const L = a[a.length - 1];
  return b.slice(1).some(x => (L.length === 1 ? x[0] === L : x === L));
}
function rvTipo_(t) {
  const n = rvNorm_(t), s = [];
  if (/paddle|\bsup\b|sunrise|amanecer|alba\b|kayak/.test(n)) s.push('sup');
  if (/sail|velero|vela|katam|catam|zeil|segel/.test(n)) s.push('vela');
  if (/ponton|pontoon/.test(n)) s.push('ponton');
  return s;
}
function rvTipoItem_(item) { const i = rvNorm_(item); return /paddle|sup|kayak/.test(i) ? 'sup' : /sail|catam|velero|mono|hobi/.test(i) ? 'vela' : 'ponton'; }
function rvDias_(a, b) { return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000); }
/**
 * Departures with customer bookings (no rentals / day passes) → {byDay: {date: [dep]}, byAv: {av: dep}}.
 * dep = {av, date, time, item, kind, names, crew, nb, gy}
 */
function rvDeps_(salRows, resRows, crewRows, tours, desde) {
  const bks = {}, crew = {}, byDay = {}, byAv = {};
  (resRows || []).forEach(r => {
    if (String(r[3]) !== 'sí' || String(r[2]) !== 'booked') return;
    const k = String(r[6]); (bks[k] = bks[k] || []).push({ n: String(r[17] || ''), gy: /^getyourguide/i.test(String(r[18] || '')) });
  });
  (crewRows || []).forEach(r => {
    const k = String(r[0]), n = String(r[5] || '').trim();
    if (!n || /extern/i.test(n + ' ' + String(r[6] || ''))) return;
    crew[k] = crew[k] || []; if (crew[k].indexOf(n) < 0) crew[k].push(n);
  });
  (salRows || []).forEach(s => {
    const av = String(s[0]), date = ymd_(s[4]), item = String(s[2] || '');
    if (!av || !date || (desde && date < desde) || !bks[av]) return;
    const t = (tours || {})[String(s[1])] || {};
    if (String(t.tipo || s[3] || '') === 'renta' || t.barco === 'otro' || /rental|day ?pass|renta\b/i.test(item)) return;
    const d = { av: av, date: date, time: hhmmCell_(s[5]), item: item, kind: rvTipoItem_(item), names: bks[av].map(x => x.n), crew: crew[av] || [], nb: bks[av].length, gy: bks[av].filter(x => x.gy).map(x => x.n) };
    (byDay[date] = byDay[date] || []).push(d); byAv[av] = d;
  });
  return { byDay: byDay, byAv: byAv };
}
/** Persons named only by a first name that somebody else in the crew also has → {person: [namesakes]} (a surname written in the text settles it) */
function rvHomonimos_(texto, personas, crewNames) {
  const toks = rvToks_(texto), out = {};
  (personas || []).forEach(p => {
    const t = rvToks_(p), otros = (crewNames || []).filter(n => n !== p && rvToks_(n)[0] === t[0]);
    if (otros.length && !t.slice(1).some(x => toks.indexOf(x) >= 0)) out[p] = otros;
  });
  return out;
}
/** review = {s, f (date), au, txt, ft (tour date of the site), personas, homonimos} → {av, como: 'nombre'|'equipo'|'', posibles: [av]} */
function rvTour_(review, deps) {
  const byDay = (deps && deps.byDay) || {}, k = rvTipo_(review.txt), kindOk = d => !k.length || k.indexOf(d.kind) >= 0;
  const orden = (a, b) => (b.date + b.time).localeCompare(a.date + a.time);
  const uno = (d, como) => ({ av: d.av, como: como, posibles: [] });
  const varios = L => ({ av: '', como: '', posibles: L.slice().sort(orden).slice(0, 6).map(d => d.av) });
  if (!review.f) return { av: '', como: '', posibles: [] };
  if (review.s === 'GY' && review.ft && byDay[review.ft]) {
    let X = byDay[review.ft];
    const gy = X.filter(d => d.gy.length); if (gy.length) X = gy;
    const tk = X.filter(kindOk); if (tk.length) X = tk;
    const a = rvToks_(review.au)[0];
    if (a && a !== 'getyourguide') { const nx = X.filter(d => (d.gy.length ? d.gy : d.names).some(n => rvToks_(n)[0] === a)); if (nx.length) X = nx; }
    return X.length === 1 ? uno(X[0], 'nombre') : varios(X);
  }
  const A = [];
  for (let i = 0; i <= 7; i++) (byDay[addDays_(review.f, -i)] || []).forEach(d => A.push(d));
  const porNombre = A.filter(d => d.names.some(n => rvNombre_(review.au, n)));
  if (porNombre.length === 1) return uno(porNombre[0], 'nombre');
  const personas = review.personas || [], homo = review.homonimos || {};
  const esta = (d, p) => d.crew.indexOf(p) >= 0 || (homo[p] || []).some(n => d.crew.indexOf(n) >= 0); // "Jesús" can be either of the two
  const wn = personas.filter(p => ['david', 'willy'].indexOf(rvToks_(p)[0]) < 0);
  const cerca = wn.length ? A.filter(d => rvDias_(review.f, d.date) <= 2 && kindOk(d) && wn.every(p => esta(d, p))) : [];
  if (cerca.length === 1) return uno(cerca[0], 'equipo');
  if (porNombre.length) return varios(porNombre);
  if (!personas.length) return { av: '', como: '', posibles: [] };
  const tres = A.filter(d => rvDias_(review.f, d.date) <= 3 && kindOk(d));
  let L = wn.length ? tres.filter(d => wn.every(p => esta(d, p))) : [];
  if (!L.length) L = tres.filter(d => personas.some(p => esta(d, p)));
  return varios(L);
}
/** Round 139: "2:30 pm" / "14:30" / "a las 2:30" → ['14:30'] (without am / pm both halves of the day) */
function rvHoras_(t) {
  const m = String(t || '').toLowerCase().match(/(?:^|[^\d:.\/-])(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s?m\b|p\.?\s?m\b|hrs?\b|h\b)?/);
  if (!m || (!m[2] && !m[3])) return [];
  const h = Number(m[1]), mm = m[2] || '00', s = x => String(x).padStart(2, '0') + ':' + mm, k = (m[3] || '')[0];
  if (h > 23 || Number(mm) > 59) return [];
  if (k === 'p') return [s(h < 12 ? h + 12 : h)];
  if (k === 'a') return [s(h === 12 ? 0 : h)];
  return h >= 1 && h <= 11 && k !== 'h' ? [s(h), s(h + 12)] : [s(h)];
}
/** Round 139: our own review: the hour the guest wrote decides when exactly one departure of that day (or the day before, "ayer / yesterday") fits */
function rvTourHora_(o, deps) {
  const hs = rvHoras_(o.to); if (!hs.length || !deps) return null;
  const ayer = /\b(ayer|yesterday)\b/i.test(o.to), k = rvTipo_(o.to), dia = ayer ? addDays_(o.f, -1) : o.f;
  let L = ((deps.byDay || {})[dia] || []).filter(d => hs.indexOf(d.time) >= 0);
  const tk = L.filter(d => k.indexOf(d.kind) >= 0); if (tk.length) L = tk;
  return L.length === 1 ? { av: L[0].av, como: 'hora', posibles: [] } : null;
}
function rvEstrellas_(st) { return st === '1-2' ? 2 : Number(st) || 0; }
function rvMala_(st) { const n = rvEstrellas_(st); return n > 0 && n <= 3; }
/** Round 137: only 5 stars are paid ('' = stars unknown: a person may mark it). 4 stars = to look at, neither paid nor bad. */
function rvPagable_(st, s) { return s !== 'IN' && (st === '' || rvEstrellas_(st) === 5); } // round 139: our own reviews never pay
function rvCuenta_(personas, dudas, st, s) {
  return s !== 'IN' && personas && personas.length && !(dudas && dudas.length) && rvEstrellas_(st) === 5 ? 'auto' : '';
}
/** Fills personas / dudas / tour / cuenta of one review. A corrected review (o.por) is left as it is. */
function rvCerca_(f, deps) { const out = [], by = (deps && deps.byDay) || {}; if (f) for (let i = 0; i <= 3; i++) (by[addDays_(f, -i)] || []).forEach(d => d.crew.forEach(n => { if (out.indexOf(n) < 0) out.push(n); })); return out; }
function rvCalcular_(o, ctx, conTour) {
  if (o.por) return o;
  const txt = [o.ti, o.tx].filter(Boolean).join('. ');
  const cerca = rvCerca_(o.f, ctx.deps), base = rvPersonas_(txt, ctx.apodos, ctx.crew, null, cerca, o.au);
  let t = { av: '', como: '', posibles: [] };
  if (conTour !== false && ctx.deps) t = (o.s === 'IN' && rvTourHora_(o, ctx.deps)) || rvTour_({ s: o.s, f: o.f, au: o.au, txt: txt + ' ' + o.to, ft: o.ft, personas: base.personas, homonimos: rvHomonimos_(txt, base.personas, ctx.crew) }, ctx.deps);
  let p = base;
  const avs = t.av ? [t.av] : t.posibles;
  if (avs.length) {
    const eq = []; avs.forEach(a => { const d = ctx.deps.byAv[a]; if (d) d.crew.forEach(n => { if (eq.indexOf(n) < 0) eq.push(n); }); });
    p = rvPersonas_(txt, ctx.apodos, ctx.crew, eq, cerca, o.au);
  }
  o.per = p.personas; o.du = p.dudas; o.av = t.av; o.como = t.como; o.pos = t.posibles;
  o.c = rvCuenta_(o.per, o.du, o.st, o.s);
  return o;
}
function rvSafe_(s) { s = String(s === undefined || s === null ? '' : s).slice(0, 5000); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function rvText_(v) { const s = v instanceof Date ? ymd_(v) : String(v === undefined || v === null ? '' : v); return /^'[=+\-@]/.test(s) ? s.slice(1) : s; }
function rvJson_(v) { try { const x = JSON.parse(String(v || '[]')); return Array.isArray(x) ? x : []; } catch (e) { return []; } }
function rvFromRow_(r, i) {
  return { row: i + 2, id: String(r[0]), s: String(r[1]), ref: rvText_(r[2]), f: rvText_(r[3]).slice(0, 10), st: rvText_(r[4]), au: rvText_(r[5]), ti: rvText_(r[6]), tx: rvText_(r[7]), to: rvText_(r[8]), ft: rvText_(r[9]).slice(0, 10),
    per: rvJson_(r[10]), du: rvJson_(r[11]), c: String(r[12] || ''), av: rvText_(r[13]), como: String(r[14] || ''), pos: rvJson_(r[15]).map(String), por: String(r[16] || ''), cor: rvText_(r[17]), orig: String(r[18] || ''), creado: rvText_(r[19]), cid: String(r[20] || '') };
}
function rvToRow_(o) {
  return [o.id, o.s, o.ref, o.f, o.st, rvSafe_(o.au), rvSafe_(o.ti), rvSafe_(o.tx), rvSafe_(o.to), o.ft || '', JSON.stringify(o.per || []), JSON.stringify(o.du || []), o.c || '', o.av || '', o.como || '', JSON.stringify(o.pos || []), o.por || '', o.cor || '', o.orig || '', o.creado || '', o.cid || ''];
}
function rvNuevo_(x, id, orig, ahora) {
  return { row: 0, id: id, s: x.s, ref: String(x.ref || ''), f: String(x.f || '').slice(0, 10), st: String(x.st || ''), au: x.au || '', ti: x.ti || '', tx: x.tx || '', to: x.to || '', ft: String(x.ft || '').slice(0, 10),
    per: [], du: [], c: '', av: '', como: '', pos: [], por: '', cor: '', orig: orig, creado: ahora, cid: '' };
}
function rvSigId_(rows) { return rows.reduce((m, o) => Math.max(m, Number(String(o.id).replace(/^RV/, '')) || 0), 0); }
function rvId_(n) { return 'RV' + String(n).padStart(6, '0'); }
/** The stored review that is the same as x (same reference, else the same text / title / author within a few days); claimed = ids already taken in this pass */
function rvBuscar_(rows, x, claimed) {
  const fam = s => (s === 'VI' ? 'TA' : s), libre = o => !claimed || !claimed[o.id];
  if (x.ref) { const e = rows.find(o => o.ref === x.ref && fam(o.s) === fam(x.s) && libre(o)); if (e) return e; }
  const tx = rvNorm_(x.tx), ti = rvNorm_(x.ti), au = rvNorm_(x.au);
  return rows.find(o => {
    if (!libre(o) || fam(o.s) !== fam(x.s) || Math.abs(rvDias_(o.f, x.f)) > 4) return false;
    if (fam(x.s) === 'TA' && /^\d+$/.test(o.ref) && /^\d+$/.test(x.ref)) return false; // two different TripAdvisor ids = two reviews
    const ot = rvNorm_(o.tx);
    if (tx.length >= 20 && ot.length >= 20) { const n = Math.min(40, tx.length, ot.length); return tx.slice(0, n) === ot.slice(0, n); }
    if (fam(x.s) === 'TA') {
      const oti = rvNorm_(o.ti), cerca = Math.abs(rvDias_(o.f, x.f)) <= 2;
      if (ti === oti) return ti.length >= 6 || (!!ti && cerca); // round 140: "Super", "Good" too, when only a day or two apart
      return o.orig === 'historia' && !!ti && cerca && oti.endsWith(' ' + ti); // history titles that start with the author's nick
    }
    if (x.s === 'GO') return !!au && au === rvNorm_(o.au) && (!o.st || !x.st || o.st === x.st);
    if (x.s === 'GY') return (!tx || !ot) && o.st === String(x.st) && Math.abs(rvDias_(o.f, x.f)) <= (rvMala_(o.st) ? 4 : 1) && (!o.to || !x.to || rvNorm_(o.to) === rvNorm_(x.to));
    return false;
  }) || null;
}
/** Text cut by the e-mail: these rows wait for Apify */
function rvProvisional_(o) { return o.orig === 'correo' && (o.s === 'TA' || o.s === 'GO'); }
/** Fill a stored review with a better version of itself (never touches the person's choices). → changed */
function rvFusionar_(o, x) {
  const antes = JSON.stringify([o.ref, o.au, o.ti, o.tx, o.to, o.ft, o.st, o.orig]);
  const prov = rvProvisional_(o);
  if (x.ref && (!o.ref || prov)) o.ref = String(x.ref);
  if (x.au && (!o.au || prov)) o.au = x.au;
  if (x.ti && (!o.ti || prov)) o.ti = x.ti;
  if (x.tx && (!o.tx || (prov && x.tx.length >= o.tx.length))) o.tx = x.tx;
  if (x.to && !o.to) o.to = x.to;
  if (x.ft && !o.ft) o.ft = String(x.ft).slice(0, 10);
  if (x.st && !o.st) o.st = String(x.st);
  return JSON.stringify([o.ref, o.au, o.ti, o.tx, o.to, o.ft, o.st, o.orig]) !== antes;
}
/** One Apify dataset item → review fields (null when unusable) */
function rvApifyItem_(site, it) {
  if (!it) return null;
  if (site === 'TA') {
    const u = it.user || {}, m = String(it.url || '').match(/-r\d+-(.*?)-Bacalar/), tour = m ? m[1].replace(/_/g, ' ') : '';
    const x = { s: 'TA', ref: String(it.id || ''), f: String(it.publishedDate || '').slice(0, 10), st: String(it.rating || ''), au: u.name || u['user.name'] || it['user.name'] || u.username || '', ti: it.title || '', tx: it.text || '', to: tour === 'Adventure Lab' ? '' : tour };
    return x.ref && /^\d{4}-\d\d-\d\d$/.test(x.f) ? x : null;
  }
  const t = Date.parse(it.publishedAtDate || '');
  if (!it.reviewId || !t) return null;
  return { s: 'GO', ref: String(it.reviewId), f: new Date(t - 5 * 3600000).toISOString().slice(0, 10), st: String(it.stars || ''), au: it.name || '', ti: '', tx: it.text || '', to: '' };
}
function rvPagos_(cfg) { const n = k => { const v = Number((cfg || {})[k]); return isFinite(v) && v >= 0 ? v : 50; }; return { TA: n('review_pago_ta'), VI: n('review_pago_vi'), GO: n('review_pago_go'), GY: n('review_pago_gy') }; }
function rvContada_(o) { return (o.c === 'auto' || o.c === 'sí') && rvPagable_(o.st, o.s); }
/** Round 139: written by the team and not corrected since: `por` is only its author, the bell still has to tell */
function rvRecien_(o) { return o.s === 'IN' && /^equipo:/.test(o.orig) && o.cor === o.creado; }
function rvPorMarcar_(o, desde) { return !o.c && rvPagable_(o.st, o.s) && (o.du.length > 0 || (o.st === '' && o.per.length > 0)) && o.f >= desde; }
/** → {avisos: {marcar, malas, sinTexto}, mes: {yyyy-MM: {person: {n, s: {site: shares}}}}} (money is shares × the price in force) */
function rvResumen_(rows, desde, today) {
  const d14 = addDays_(today, -14), d3 = addDays_(today, -3), mes = {};
  const m0 = today.slice(0, 7) + '-01', m2 = addDays_(addDays_(m0, -1).slice(0, 7) + '-01', -1).slice(0, 7) + '-01';
  const av = { marcar: 0, malas: [], sinTexto: 0 };
  rows.forEach(o => {
    if (rvPorMarcar_(o, desde)) av.marcar++;
    const n = rvEstrellas_(o.st);
    if (n && n <= 4 && (!o.por || rvRecien_(o)) && o.f >= d14) av.malas.push({ id: o.id, s: o.s, f: o.f, st: n }); // 4 = only to look at
    if (o.s === 'TA' && !o.tx && !o.por && o.orig === 'correo' && o.f <= d3) av.sinTexto++;
    if (!rvContada_(o) || !o.per.length || o.f < desde || o.f < m2) return;
    const m = mes[o.f.slice(0, 7)] = mes[o.f.slice(0, 7)] || {};
    o.per.forEach(p => { const x = m[p] = m[p] || { n: 0, s: {} }; x.n++; x.s[o.s] = Math.round(((x.s[o.s] || 0) + 1 / o.per.length) * 10000) / 10000; });
  });
  av.malas = av.malas.sort((a, b) => b.f.localeCompare(a.f)).slice(0, 10);
  return { avisos: av, mes: mes };
}
/** getData: bell entries from the stored summary (no sheet read) */
function rvAvisosDe_(json, today, admin) {
  let a; try { a = JSON.parse(json || 'null'); } catch (e) { a = null; }
  if (!a) return [];
  const out = [], MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  if (a.marcar > 0) out.push({ tipo: 'reviews', rol: 'todos', texto: a.marcar === 1 ? '1 review por marcar' : a.marcar + ' reviews por marcar' });
  (a.malas || []).forEach(m => { if (m.f >= addDays_(today, -14)) out.push({ tipo: 'review', rol: 'todos', rid: m.id, texto: (m.st === 4 ? 'Review de 4 estrellas: ' : 'Review mala: ') + (RVW_SITIOS[m.s] || m.s) + ' · ' + Number(m.f.slice(8, 10)) + ' ' + MES[Number(m.f.slice(5, 7)) - 1] }); });
  if (admin && a.sinTexto > 0) out.push({ tipo: 'reviewsTxt', rol: 'admin', texto: a.sinTexto === 1 ? '1 review de TripAdvisor sin texto' : a.sinTexto + ' reviews de TripAdvisor sin texto' });
  return out;
}
/** getData: {yyyy-MM: {person: {n, mxn}}} */
function rvMesDe_(json, cfg, reglasJson, faltasJson) {
  let m; try { m = JSON.parse(json || 'null'); } catch (e) { m = null; }
  const pago = rvPagos_(cfg), out = {}, lee = j => { try { return JSON.parse(j || 'null') || {}; } catch (e) { return {}; } };
  const reglas = lee(reglasJson), pct = lee(faltasJson);
  Object.keys(m || {}).forEach(mes => {
    const pm = bonReglaDe_(reglas.r || [], mes, pago), fm = pct[mes] || {}; // round 141: rates of that month, minus the faults
    out[mes] = {};
    Object.keys(m[mes]).forEach(p => { const x = m[mes][p]; out[mes][p] = { n: x.n, mxn: Math.round(Object.keys(x.s).reduce((t, s) => t + x.s[s] * pm[s], 0) * (100 - (fm[p] || 0))) / 100 }; if (fm[p]) out[mes][p].pct = fm[p]; });
  });
  return out;
}

// ---------------- sheets ----------------
function rvRows_(ss) {
  const sh = sheetByName_(ss, RVW_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, RVW_HEADERS.length).getValues().map(rvFromRow_).filter(o => o.id);
}
function rvGuardar_(ss, filas, nuevas) {
  if (!filas.length && !nuevas.length) return;
  const sh = sheet_(ss, RVW_TAB, RVW_HEADERS);
  const texto = (row, n) => RVW_TXT_COLS_.forEach(c => sh.getRange(row, c, n, 1).setNumberFormat('@'));
  filas.forEach(o => { texto(o.row, 1); sh.getRange(o.row, 1, 1, RVW_HEADERS.length).setValues([rvToRow_(o)]); });
  if (nuevas.length) {
    const at = sh.getLastRow() + 1;
    if (sh.getMaxRows && sh.getMaxRows() < at + nuevas.length - 1) sh.insertRowsAfter(sh.getMaxRows(), at + nuevas.length - 1 - sh.getMaxRows());
    texto(at, nuevas.length);
    sh.getRange(at, 1, nuevas.length, RVW_HEADERS.length).setValues(nuevas.map(rvToRow_));
    nuevas.forEach((o, i) => { o.row = at + i; });
  }
}
/** Every crew name ever seen (not external captains), and those of the last 90 days */
function rvCrew_(crewRows, today) {
  const all = [], rec = [], desde = addDays_(today, -90);
  (crewRows || []).forEach(r => {
    const n = String(r[5] || '').trim();
    if (!n || /extern/i.test(n + ' ' + String(r[6] || ''))) return;
    if (all.indexOf(n) < 0) all.push(n);
    if (ymd_(r[1]) >= desde && rec.indexOf(n) < 0) rec.push(n);
  });
  return { all: all, recientes: rec };
}
function rvTabla_(ss, name, width) { const sh = sheetByName_(ss, name); return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues() : []; }
/** Nicknames from the tab (seeded once when `escribir`) */
function rvApodos_(ss, crew, escribir) {
  let rows = rvTabla_(ss, RVW_APO_TAB, 2);
  if (!rows.length) {
    const seed = rvSeedApodos_(crew);
    if (escribir) { const sh = sheet_(ss, RVW_APO_TAB, RVW_APO_HEADERS); sh.getRange(2, 1, seed.length, 4).setValues(seed.map(r => [r[0], r[1], 'inicial', ''])); }
    rows = seed;
  }
  return rvApodoMap_(rows);
}
/** What the engine needs: nicknames, crew names, departures since `desde` */
function rvCtx_(ss, today, desde, escribir) {
  const crewRows = rvTabla_(ss, 'Tripulación', CREW_HEADERS.length), crew = rvCrew_(crewRows, today);
  const tours = toursFromRows_(rvTabla_(ss, 'Tours', 9));
  const deps = rvDeps_(rvTabla_(ss, 'Salidas', SAL_HEADERS.length), rvTabla_(ss, 'Reservas', 19), crewRows, tours, desde);
  return { apodos: rvApodos_(ss, crew.all, escribir), crew: crew.all, recientes: crew.recientes, deps: deps };
}
function rvNotificar_(ss, rows, today) {
  const cfg = readConfig_(ss), r = rvResumen_(rows, String(cfg.review_desde || '2027-01-01'), today);
  PropertiesService.getScriptProperties().setProperties({ RVW_AVISOS: JSON.stringify(r.avisos), RVW_MES: JSON.stringify(r.mes) });
}
function rvProp_(props, k) { try { return JSON.parse(props.getProperty(k) || '{}') || {}; } catch (e) { return {}; } }
function rvLock_(fn) {
  const lock = LockService.getScriptLock(), had = lock.hasLock();
  if (!had && !lock.tryLock(10000)) return false;
  try { fn(); return true; } finally { if (!had) { try { lock.releaseLock(); } catch (e) {} } }
}

// ---------------- intake (15-min trigger) ----------------
const RVW_APIFY = 'https://api.apify.com/v2/';
const RVW_ACTOR = { TA: 'maxcopell~tripadvisor-reviews', GO: 'compass~google-maps-reviews-scraper' };
function rvInput_(site, desde) {
  const d = addDays_(desde, -1);
  if (site === 'TA') return { disableMachineTranslations: true, lastReviewDate: d, maxItemsPerQuery: 60, reviewRatings: ['ALL_REVIEW_RATINGS'], reviewsLanguages: ['ALL_REVIEW_LANGUAGES'], scrapeReviewerInfo: true,
    startUrls: [{ url: 'https://www.tripadvisor.com/Attraction_Review-g1202648-d12827377-Reviews-Adventure_Lab-Bacalar_Yucatan_Peninsula.html' }] };
  return { language: 'es-419', maxReviews: 20, personalData: true, placeIds: ['ChIJG52W35m3W48RddxvUJzP0xY', 'ChIJ5227LjmxW48RCTsZXsqLs4M'], reviewsOrigin: 'google', reviewsSort: 'newest', reviewsStartDate: d };
}
function rvApi_(token, path, body) {
  const opt = { method: body ? 'post' : 'get', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(RVW_APIFY + path, opt), code = r.getResponseCode();
  if (code < 200 || code > 299) throw new Error('Apify HTTP ' + code);
  return JSON.parse(r.getContentText());
}
/** E-mail rows not processed yet → reviews. Cut texts mark that Apify has to be asked. */
function rvCorreo_(ss, st) {
  const sh = sheetByName_(ss, RVW_CORREO_TAB);
  if (!sh || sh.getLastRow() < 2) return;
  const n = sh.getLastRow() - 1, rows = sh.getRange(2, 1, n, 11).getValues();
  const nuevas = rows.map((r, i) => ({ r: r, i: i })).filter(x => !String(x.r[10] || '') && String(x.r[0] || ''));
  if (!nuevas.length) return;
  const claimed = {};
  nuevas.forEach(({ r, i }) => {
    const x = { s: String(r[3]), f: rvText_(r[2]).slice(0, 10), to: rvText_(r[4]), ti: rvText_(r[5]), st: rvText_(r[6]), au: rvText_(r[7]), tx: rvText_(r[8]), ref: rvText_(r[9]) };
    if (!RVW_SITIOS[x.s] || !/^\d{4}-\d\d-\d\d$/.test(x.f)) return;
    // ask Apify only for recent mails whose review we do not have complete (an old mail must not block the new ones)
    const pedir = () => { if ((x.s === 'TA' || x.s === 'GO') && rvDias_(st.ahora.slice(0, 10), x.f) <= 10 && (!st.pend[x.s] || x.f < st.pend[x.s])) st.pend[x.s] = x.f; };
    if (x.s === 'GO' && x.ti === 'varias') { pedir(); return; } // "you got N reviews": no data in the e-mail
    if (x.s === 'GO') x.ti = '';
    const o = rvBuscar_(st.rows, x, claimed);
    if (o) { claimed[o.id] = 1; if (rvProvisional_(o)) pedir(); if (rvFusionar_(o, x)) st.tocada(o, true); return; }
    pedir();
    const k = rvNuevo_(x, rvId_(++st.n), 'correo', st.ahora);
    claimed[k.id] = 1; st.rows.push(k); st.tocada(k, true);
  });
  nuevas.forEach(({ i }) => sh.getRange(i + 2, 11).setValue(st.ahora));
}
/**
 * Round 138: the icon of each site is downloaded ONCE by the server (Script Property RVW_LOGO_<site>, data URL) and
 * travels with getReviews; the phone keeps it. A failure is tried again the next day; never throws.
 */
const RVW_DOM_ = { TA: 'www.tripadvisor.com', GY: 'www.getyourguide.com', GO: 'www.google.com', VI: 'www.viator.com' };
function rvLogos_(props) {
  const out = {};
  Object.keys(RVW_DOM_).forEach(s => { const v = props.getProperty('RVW_LOGO_' + s); if (v) out[s] = v; });
  return out;
}
function rvLogosBajar_(props, today) {
  try {
    const faltan = Object.keys(RVW_DOM_).filter(s => !props.getProperty('RVW_LOGO_' + s));
    if (!faltan.length || props.getProperty('RVW_LOGO_DIA') === today) return 0;
    props.setProperty('RVW_LOGO_DIA', today);
    let n = 0;
    faltan.forEach(s => {
      [64, 32].some(sz => {
        try {
          const r = UrlFetchApp.fetch('https://www.google.com/s2/favicons?domain=' + RVW_DOM_[s] + '&sz=' + sz, { muteHttpExceptions: true });
          if (r.getResponseCode() !== 200) return false;
          const b = r.getBlob(), t = String(b.getContentType() || '').split(';')[0];
          if (!/^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)$/.test(t)) return false;
          const v = 'data:' + t + ';base64,' + Utilities.base64Encode(b.getBytes());
          if (v.length > 8500) return false; // a Script Property holds 9 KB
          props.setProperty('RVW_LOGO_' + s, v); n++; return true;
        } catch (e) { return false; }
      });
    });
    if (n) bumpDataVer_();
    return n;
  } catch (e) { return 0; }
}
/** Round 139: what guests sent from docs/opinion/ (tab "Reviews link", appended without lock) → reviews */
function rvLinkFilas_(ss) {
  const sh = sheetByName_(ss, RVW_LINK_TAB);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, RVW_LINK_HEADERS.length).getValues().map((r, i) => ({ r: r, row: i + 2 })).filter(x => !String(x.r[7] || '') && x.r[0] !== '');
}
function rvLink_(ss, st) {
  const L = rvLinkFilas_(ss), vistos = {};
  if (!L.length) return;
  st.rows.forEach(o => { if (o.s === 'IN' && o.ref) vistos[o.ref] = 1; });
  L.forEach(({ r }) => {
    const txt = i => rvText_(r[i]).replace(/^'/, ''), cid = cidOf_(txt(6)), f = (r[0] instanceof Date ? ymd_(r[0]) : rvText_(r[0])).slice(0, 10), n = Math.round(Number(rvText_(r[1])));
    if ((cid && vistos[cid]) || !(n >= 1 && n <= 5) || !/^\d{4}-\d\d-\d\d$/.test(f)) return;
    if (cid) vistos[cid] = 1;
    const k = rvNuevo_({ s: 'IN', ref: cid, f: f, st: n, tx: txt(2), to: txt(3), au: txt(4) }, rvId_(++st.n), 'link', st.ahora);
    st.rows.push(k); st.tocada(k, true);
  });
  return L;
}
function reviewsTick_(ss, maxMs, now) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  const t0 = Date.now(), cap = maxMs || 40000, ahoraMs = now || Date.now();
  const props = PropertiesService.getScriptProperties();
  const today = fmtTz_(new Date(ahoraMs), 'yyyy-MM-dd'), ahora = fmtTz_(new Date(ahoraMs), 'yyyy-MM-dd HH:mm');
  rvLogosBajar_(props, today);
  const pend = rvProp_(props, 'RVW_PEND'), runs = rvProp_(props, 'RVW_RUN'), last = rvProp_(props, 'RVW_LAST');
  const correo = sheetByName_(ss, RVW_CORREO_TAB);
  const hayCorreo = !!(correo && correo.getLastRow() > 1 && correo.getRange(2, 11, correo.getLastRow() - 1, 1).getValues().some(r => !String(r[0] || '')));
  const recalc = !!sheetByName_(ss, RVW_TAB) && ahoraMs - (Number(props.getProperty('RVW_RECALC')) || 0) >= 3600000;
  const token = props.getProperty('APIFY_TOKEN');
  const hayLink = rvLinkFilas_(ss).length > 0;
  if (!hayCorreo && !hayLink && !recalc && !(token && (Object.keys(pend).length || Object.keys(runs).length))) return { nada: true };
  let cambios = 0;
  /** One pass under the lock: read, change, save, refresh the summaries */
  const aplicar = fn => rvLock_(() => {
    const rows = rvRows_(ss), sucias = {}, nuevas = [], calcular = {};
    let ctx = null;
    const st = { rows: rows, pend: pend, ahora: ahora, n: rvSigId_(rows), tocada: (o, calc) => { if (!o.row) { if (nuevas.indexOf(o) < 0) nuevas.push(o); } else sucias[o.id] = o; if (calc) calcular[o.id] = o; } };
    fn(st);
    const lista = Object.keys(calcular).map(k => calcular[k]);
    if (lista.length) {
      const min = lista.reduce((m, o) => (o.f && o.f < m ? o.f : m), today);
      ctx = rvCtx_(ss, today, addDays_(min < RVW_TOUR_DESDE ? RVW_TOUR_DESDE : min, -8), true);
      lista.forEach(o => {
        const antes = JSON.stringify(rvToRow_(o));
        rvCalcular_(o, ctx, o.f >= RVW_TOUR_DESDE);
        if (JSON.stringify(rvToRow_(o)) !== antes) st.tocada(o);
      });
    }
    const viejas = Object.keys(sucias).map(k => sucias[k]);
    rvGuardar_(ss, viejas, nuevas);
    cambios += viejas.length + nuevas.length;
    rvNotificar_(ss, rows, today);
  });
  // 1. e-mails
  if (hayCorreo) aplicar(st => rvCorreo_(ss, st));
  if (hayLink) {
    let L = null;
    if (aplicar(st => { L = rvLink_(ss, st); }) && L) { const sh = sheetByName_(ss, RVW_LINK_TAB); L.forEach(x => sh.getRange(x.row, 8).setValue(ahora)); } // after the reviews are saved: a failure repeats, never loses
  }
  // 2. Apify (HTTP outside the lock)
  const recibidos = {};
  if (token) ['TA', 'GO'].forEach(site => {
    if (Date.now() - t0 > cap) return;
    try {
      const run = runs[site];
      if (run) {
        const d = rvApi_(token, 'actor-runs/' + run.id).data || {};
        if (d.status === 'SUCCEEDED') { recibidos[site] = rvApi_(token, 'datasets/' + run.ds + '/items?clean=true') || []; delete runs[site]; }
        else if (['FAILED', 'ABORTED', 'TIMED-OUT'].indexOf(d.status) >= 0 || ahoraMs - run.at > 6 * 3600000) { delete runs[site]; logError_(ss, 'reviewsTick_', 'Apify ' + site + ': la búsqueda terminó en ' + (d.status || 'sin respuesta'), ''); }
      } else if (pend[site]) {
        if (rvDias_(today, pend[site]) > 10) { delete pend[site]; return; }
        if (ahoraMs - (last[site] || 0) < 20 * 3600000) return;
        last[site] = ahoraMs; // also when it fails: one attempt per 20 h
        const d = rvApi_(token, 'acts/' + RVW_ACTOR[site] + '/runs?maxTotalChargeUsd=0.5', rvInput_(site, pend[site])).data || {};
        runs[site] = { id: d.id, ds: d.defaultDatasetId, at: ahoraMs };
      }
    } catch (e) { logError_(ss, 'reviewsTick_', 'Apify ' + site + ': ' + String((e && e.message) || e).split(token).join('•••'), ''); }
  });
  // 3. merge what arrived + recompute the last 10 days
  let ok = true;
  if ((Object.keys(recibidos).length || recalc) && Date.now() - t0 < cap) ok = aplicar(st => {
    const claimed = {};
    Object.keys(recibidos).forEach(site => {
      recibidos[site].forEach(it => {
        const x = rvApifyItem_(site, it);
        if (!x) return;
        const o = rvBuscar_(st.rows, x, claimed);
        if (o) { claimed[o.id] = 1; const prov = rvProvisional_(o); const ch = rvFusionar_(o, x); if (prov && o.tx) o.orig = 'apify'; if (ch || prov) st.tocada(o, true); return; }
        const k = rvNuevo_(x, rvId_(++st.n), 'apify', ahora);
        claimed[k.id] = 1; st.rows.push(k); st.tocada(k, true);
      });
      const faltan = st.rows.filter(o => o.s === site && rvProvisional_(o) && rvDias_(today, o.f) <= 5).map(o => o.f).sort();
      if (faltan.length) st.pend[site] = faltan[0]; else delete st.pend[site];
    });
    if (recalc) st.rows.filter(o => !o.por && o.f >= addDays_(today, -10)).forEach(o => st.tocada(o, true));
  });
  else if (Object.keys(recibidos).length) ok = false;
  const p = { RVW_PEND: JSON.stringify(pend), RVW_LAST: JSON.stringify(last) };
  if (ok) p.RVW_RUN = JSON.stringify(runs); // a result that could not be saved is fetched again
  if (recalc && ok) p.RVW_RECALC = String(ahoraMs);
  props.setProperties(p);
  if (cambios) bumpDataVer_();
  return { cambios: cambios };
}

// ---------------- one-time history import ----------------
function migrateReviewsHistoria20261223_(ss, io) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R136_HIS')) return { ya: true };
  let datos = io && io.datos;
  if (!datos) {
    const it = DriveApp.getFilesByName(RVW_HIS_FILE);
    if (!it.hasNext()) return { falta: true };
    const blob = it.next().getBlob(); blob.setContentType('application/x-gzip');
    datos = JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
  }
  let out = { ocupado: true };
  rvLock_(() => {
    const now = new Date(), today = fmtTz_(now, 'yyyy-MM-dd'), ahora = fmtTz_(now, 'yyyy-MM-dd HH:mm');
    const rows = rvRows_(ss), previas = rows.slice(), sucias = [], nuevas = [], claimed = {};
    const ctx = rvCtx_(ss, today, addDays_(RVW_TOUR_DESDE, -8), true);
    let n = rvSigId_(rows);
    datos.forEach(d => {
      const x = { s: String(d[0]), ref: String(d[1] || ''), f: String(d[2] || '').slice(0, 10), st: String(d[3] || ''), au: String(d[4] || ''), ti: String(d[5] || ''), tx: String(d[6] || ''), to: String(d[7] || ''), ft: String(d[8] || '') };
      if (!RVW_SITIOS[x.s] || !/^\d{4}-\d\d-\d\d$/.test(x.f)) return;
      const o = previas.length ? rvBuscar_(previas, x, claimed) : null; // e-mail rows that arrived before the history
      if (o) {
        claimed[o.id] = 1;
        ['ref', 'au', 'ti', 'tx', 'to', 'ft', 'st'].forEach(k => { if (x[k] && !(o.por && k === 'st')) o[k] = x[k]; });
        o.orig = 'historia'; rvCalcular_(o, ctx, o.f >= RVW_TOUR_DESDE); sucias.push(o); return;
      }
      const k = rvNuevo_(x, rvId_(++n), 'historia', ahora);
      rvCalcular_(k, ctx, k.f >= RVW_TOUR_DESDE); nuevas.push(k);
    });
    rvGuardar_(ss, sucias, nuevas);
    rvNotificar_(ss, rows.concat(nuevas), today);
    props.setProperty('MIG_R136_HIS', ahora);
    bumpDataVer_();
    out = { nuevas: nuevas.length, unidas: sucias.length };
  });
  return out;
}

// ---------------- API ----------------
function rvEquipo_(recientes, usuarios) {
  const out = recientes.slice();
  (usuarios || []).forEach(u => { const t = rvToks_(u); if (t.length && !out.some(n => { const x = rvToks_(n); return t.every(w => x.indexOf(w) >= 0); })) out.push(u); });
  return out.sort((a, b) => a.localeCompare(b));
}
function rvMesAntes_(d) {
  const [y, m, dd] = d.split('-').map(Number), ult = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 2, Math.min(dd, ult))).toISOString().slice(0, 10);
}
function rvStats_(L) {
  const con = L.filter(o => rvEstrellas_(o.st) > 0);
  return { n: L.length, avg: con.length ? Math.round(con.reduce((t, o) => t + rvEstrellas_(o.st), 0) / con.length * 100) / 100 : null, malas: L.filter(o => rvMala_(o.st)).length, c4: L.filter(o => rvEstrellas_(o.st) === 4).length };
}
/** Pure: the answer of getReviews */
function rvReporte_(rows, desde, hasta, ctx, cfg, dinero, today, usuarios, reglas) {
  const pm = {}, pagoDe = f => { const k = String(f).slice(0, 7); return pm[k] || (pm[k] = bonReglaDe_(reglas || [], k, rvPagos_(cfg))); }; // round 141: each month has its amounts
  const L = rows.filter(o => o.f >= desde && o.f <= hasta).sort((a, b) => (b.f + b.id).localeCompare(a.f + a.id));
  const dep = av => { const d = av && ctx.deps.byAv[av]; return d ? { av: d.av, item: d.item, f: d.date, h: d.time, crew: d.crew, nb: d.nb } : null; };
  const pa = rvMesAntes_(desde), pb = rvMesAntes_(hasta), pago = pagoDe(hasta), pdesde = String(cfg.review_desde || '2027-01-01');
  const sitios = Object.keys(RVW_SITIOS).map(s => Object.assign({ s: s }, rvStats_(L.filter(o => o.s === s)), { prev: rows.filter(o => o.s === s && o.f >= pa && o.f <= pb).length })).filter(x => x.n || x.prev);
  const per = {};
  L.forEach(o => {
    if (o.c === 'no') return;
    const nombres = o.per.concat(o.c ? [] : o.du.map(d => d.sugerido).filter(p => o.per.indexOf(p) < 0));
    nombres.forEach(p => {
      const x = per[p] = per[p] || { n: p, k: 0, pend: 0, mxn: 0 };
      x.k++;
      if (!rvPagable_(o.st, o.s)) return; // 4 stars or less: named, not paid
      if (!o.c) x.pend++; else if (o.f >= pdesde && o.per.length) x.mxn += pagoDe(o.f)[o.s] / o.per.length;
    });
  });
  const personas = Object.keys(per).map(p => { const x = per[p]; if (dinero) x.mxn = Math.round(x.mxn * 100) / 100; else delete x.mxn; return x; }).sort((a, b) => b.k - a.k || a.n.localeCompare(b.n));
  const d3 = addDays_(today, -3);
  const out = {
    ok: true, desde: desde, hasta: hasta, dinero: dinero, pdesde: pdesde,
    rows: L.map(o => ({ id: o.id, s: o.s, f: o.f, st: o.st, au: o.au, ti: o.ti, tx: o.tx, to: o.to, ft: o.ft, per: o.per, du: o.du.map(d => ({ p: d.palabra, sug: d.sugerido })), c: o.c, av: o.av, como: o.como, tour: dep(o.av), pos: o.av ? [] : o.pos.map(dep).filter(Boolean), de: o.s === 'IN' ? o.orig.replace(/^equipo:/, '') : undefined, cid: o.s === 'IN' ? o.ref : undefined })),
    sitios: sitios, personas: personas, equipo: rvEquipo_(ctx.recientes, usuarios), total: rvStats_(L),
    sinTexto: rows.filter(o => o.s === 'TA' && !o.tx && !o.por && o.orig === 'correo' && o.f <= d3).length
  };
  if (dinero) { L.forEach(o => pagoDe(o.f)); out.pagos = { TA: pago.TA, VI: pago.VI, GO: pago.GO, GY: pago.GY }; out.pagosMes = pm; }
  return out;
}
function rvUsuarios_(ss) { return usersFromRows_(rvTabla_(ss, 'Usuarios', USR_HEADERS.length)).filter(u => u.activo).map(u => u.nombre); }
function getReviews(pin, desde, hasta, opts) {
  const u = auth_(pin, 'reviews'), dinero = u.puesto !== 'comercial', today = today_();
  const esF = v => /^\d{4}-\d\d-\d\d$/.test(String(v || ''));
  let a = esF(desde) ? desde : today.slice(0, 7) + '-01', b = esF(hasta) ? hasta : today;
  if (a > b) { const t = a; a = b; b = t; }
  return Object.assign({}, repCached_('rvw', [a, b, dinero ? 1 : 0], opts, () => {
    const ss = ss_(), rows = rvRows_(ss), L = rows.filter(o => o.f >= a && o.f <= b);
    const min = L.reduce((m, o) => (o.f < m ? o.f : m), b);
    const ctx = rvCtx_(ss, today, addDays_(min, -40), false);
    return Object.assign(rvReporte_(rows, a, b, ctx, readConfig_(ss), dinero, today, rvUsuarios_(ss), bonReglas_(ss)), { logos: rvLogos_(PropertiesService.getScriptProperties()) });
  }), { faltas: dinero && bonPuede_(readConfig_(ss_()), u) });
}
/**
 * Round 139: a guest sends the page docs/opinion/ (NO PIN: anybody can call this). It only appends one short row to "Reviews link"
 * (no lock, nothing is read or returned); the 15-min run turns it into a review. Limits: lengths, 60 per hour, 300 per day.
 */
function opinionCliente(p) {
  p = p && typeof p === 'object' ? p : {};
  const t = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
  const n = Number(p.st), cid = cidOf_(p.cid);
  if (!(n >= 1 && n <= 5) || n !== Math.round(n) || cid.length < 8) throw new Error('Datos incompletos');
  if (t(p.web, 10)) return { ok: true }; // hidden field: only robots fill it
  const c = CacheService.getScriptCache(), now = new Date(), ahora = fmtTz_(now, 'yyyy-MM-dd HH:mm');
  if (c.get('opn:c:' + cid)) return { ok: true, dup: true };
  [['opn:h:' + ahora.slice(0, 13), 60, 3600], ['opn:d:' + ahora.slice(0, 10), 300, 21600]].forEach(([k, max, ttl]) => {
    const v = Number(c.get(k)) || 0;
    if (v >= max) throw new Error('Demasiados envíos, intenta más tarde');
    c.put(k, String(v + 1), ttl);
  });
  sheet_(ss_(), RVW_LINK_TAB, RVW_LINK_HEADERS).appendRow([now, n].concat([t(p.tx, 2000), t(p.to, 120), t(p.au, 60), p.lang === 'es' ? 'es' : 'en', cid].map(v => (v ? "'" + v : '')), [''])) /* the leading ' = plain text: never a formula, a date or a number */;
  c.put('opn:c:' + cid, '1', 21600);
  return { ok: true };
}
/** Round 139: somebody of the team writes down what a guest said. p = {st, tx, av, au, personas, cid} */
function addReview(pin, p) {
  const u = auth_(pin, 'reviews');
  p = p || {};
  const n = Number(p.st), cid = cidOf_(p.cid), t = (v, m) => String(v === undefined || v === null ? '' : v).trim().slice(0, m), av = String(p.av || '');
  if (!(n >= 1 && n <= 5) || n !== Math.round(n)) throw new Error('Faltan las estrellas');
  if (p.personas !== undefined && (!Array.isArray(p.personas) || p.personas.length > 10)) throw new Error('Personas inválidas');
  const per = (p.personas || []).map(x => t(x, 80)).filter((x, i, L) => x && x !== '-' && L.indexOf(x) === i);
  return withLock_(() => {
    const ss = ss_(), rows = rvRows_(ss), ya = cid && rows.find(o => o.s === 'IN' && o.ref === cid);
    if (ya) return { ok: true, id: ya.id, dup: true };
    if (av && !rvTabla_(ss, 'Salidas', 1).some(r => String(r[0]) === av)) throw new Error('No encontré la salida');
    const today = today_(), ahora = fmtTz_(new Date(), 'yyyy-MM-dd HH:mm');
    const o = rvNuevo_({ s: 'IN', ref: cid, f: today, st: n, tx: t(p.tx, 2000), au: t(p.au, 60) }, rvId_(rvSigId_(rows) + 1), 'equipo:' + u.nombre, ahora);
    if (!per.length || !av) rvCalcular_(o, rvCtx_(ss, today, addDays_(today, -8), true));
    if (per.length) { o.per = per; o.du = []; }
    if (av) { o.av = av; o.como = 'manual'; o.pos = []; }
    if (per.length || av) { o.por = u.nombre; o.cor = ahora; }
    rows.push(o); rvGuardar_(ss, [], [o]); rvNotificar_(ss, rows, today);
    return { ok: true, id: o.id };
  });
}
function editReview(pin, p) {
  const u = auth_(pin, 'reviews');
  p = p || {};
  const nombre = v => String(v || '').trim().slice(0, 80);
  if (p.cuenta !== undefined && ['sí', 'no', ''].indexOf(p.cuenta) < 0) throw new Error('Cuenta inválida');
  return withLock_(() => {
    const ss = ss_(), rows = rvRows_(ss), o = rows.find(x => x.id === String(p.id || ''));
    if (!o) throw new Error('No encontré la review');
    const today = today_(), ahora = fmtTz_(new Date(), 'yyyy-MM-dd HH:mm'), sucias = [o];
    let ctx = null;
    if (p.personas !== undefined) {
      if (!Array.isArray(p.personas) || p.personas.length > 10) throw new Error('Personas inválidas');
      o.per = p.personas.map(nombre).filter((x, i, L) => x && x !== '-' && L.indexOf(x) === i);
      o.du = o.du.filter(d => o.per.indexOf(d.sugerido) < 0);
    }
    if (p.av !== undefined) {
      const av = String(p.av || '');
      if (av && !rvTabla_(ss, 'Salidas', 1).some(r => String(r[0]) === av)) throw new Error('No encontré la salida');
      o.av = av; o.como = av ? 'manual' : 'no se sabe';
    }
    const apodos = (Array.isArray(p.apodos) ? p.apodos : []).slice(0, 10).map(a => ({ k: rvNorm_((a || {}).palabra), p: nombre((a || {}).persona) || '-' })).filter(a => a.k && a.k.indexOf(' ') < 0);
    if (apodos.length) {
      ctx = rvCtx_(ss, today, addDays_(today, -60), true);
      const sh = sheet_(ss, RVW_APO_TAB, RVW_APO_HEADERS), claves = rvTabla_(ss, RVW_APO_TAB, 1).map(r => rvNorm_(r[0]));
      apodos.forEach(a => {
        const at = claves.indexOf(a.k), fila = [a.k, a.p, u.nombre, ahora];
        if (at >= 0) sh.getRange(at + 2, 1, 1, 4).setValues([fila]); else { sh.appendRow(fila); claves.push(a.k); }
        ctx.apodos[a.k] = a.p;
        o.du = o.du.filter(d => rvNorm_(d.palabra) !== a.k);
        if (p.personas === undefined && a.p !== '-' && o.per.indexOf(a.p) < 0) o.per.push(a.p);
        rows.forEach(r => {
          if (r === o || r.por || sucias.indexOf(r) >= 0 || !r.du.some(d => rvNorm_(d.palabra) === a.k)) return;
          rvCalcular_(r, ctx, r.f >= RVW_TOUR_DESDE); sucias.push(r);
        });
      });
    }
    if (p.cuenta !== undefined) o.c = p.cuenta;
    else if (o.c === 'auto' && !o.per.length) o.c = '';
    else if (!o.c) o.c = rvCuenta_(o.per, o.du, o.st, o.s);
    o.por = u.nombre; o.cor = ahora; o.cid = cidOf_(p.cid) || o.cid;
    rvGuardar_(ss, sucias, []);
    rvNotificar_(ss, rows, today);
    return { ok: true, id: o.id, c: o.c };
  });
}
// Apify key (owner + configuration code), stored only after Apify accepted it; never returned or logged
function apifyEstado(pin, token) { cfgTokenOk_(pin, token); return { ok: true, key: !!PropertiesService.getScriptProperties().getProperty('APIFY_TOKEN') }; }
function apifyGuardar(pin, token, clave) {
  const u = cfgTokenOk_(pin, token), p = PropertiesService.getScriptProperties();
  const key = String(clave || '').trim().replace(/^Bearer\s+/i, '');
  const log = (antes, despues) => { try { cfgLog_(ss_(), u, 'apify', 'Apify', 'Texto de las reviews', 'clave', antes, despues); } catch (e) {} };
  if (!key) { p.deleteProperty('APIFY_TOKEN'); log('guardada', 'quitada'); bumpDataVer_(); return { ok: true, key: false }; }
  if (key.length < 20 || /\s/.test(key)) throw new Error('Esa no parece una clave de Apify');
  try { rvApi_(key, 'users/me'); } catch (e) { throw new Error('Apify no aceptó la clave (' + String((e && e.message) || e).split(key).join('•••') + ')'); }
  p.setProperty('APIFY_TOKEN', key); log('', 'guardada'); bumpDataVer_();
  return { ok: true, key: true };
}

// ---------------- Round 141: Bonos (reviews of the month minus the faults) ----------------
const BON_FAL_TAB = 'Bonos faltas', BON_REG_TAB = 'Bonos reglas';
const BON_FAL_HEADERS = ['ID', 'Creado', 'Fecha', 'Persona', 'Tipo', 'Detalle', 'Pierde todo', 'Availability pk', 'Tour', 'Review ID', 'Por', 'Anulado', 'Motivo anulación', 'Anulado por', 'ID cliente'];
const BON_REG_HEADERS = ['Mes', 'TripAdvisor', 'Google', 'GetYourGuide', 'Viator', 'Primera falta %', 'Segunda falta %', 'Falta grave %', 'Por', 'Actualizado'];
const BON_TIPOS_ = { tarde: 'Llegó tarde', cancelo: 'Canceló', review: 'Mala review', dano: 'Daño por su culpa', noreporte: 'Daño no reportado', incidencia: 'Incidencia por su culpa', nollego: 'No llegó', otro: 'Otra' };
/** Pure: the rules in force in a month = the row of that month, else of the latest month before it, else the defaults */
function bonReglaDe_(reglas, mes, pago) {
  let x = null;
  (reglas || []).forEach(r => { if (r.mes <= mes && (!x || r.mes >= x.mes)) x = r; });
  const d = Object.assign({ TA: 50, GO: 50, GY: 50, VI: 50, f1: 50, f2: 100, fg: 100 }, pago || {}), o = {};
  Object.keys(d).forEach(k => { o[k] = x && x[k] !== undefined ? x[k] : d[k]; });
  return o;
}
function bonReglasDe_(rows) {
  const n = (v, d) => (v === '' || v === null || v === undefined || !isFinite(Number(v)) ? d : Number(v));
  return (rows || []).map(r => ({ mes: (r[0] instanceof Date ? ymd_(r[0]) : String(r[0] || '')).slice(0, 7), TA: n(r[1], 50), GO: n(r[2], 50), GY: n(r[3], 50), VI: n(r[4], 50), f1: n(r[5], 50), f2: n(r[6], 100), fg: n(r[7], 100) })).filter(r => /^\d{4}-\d\d$/.test(r.mes));
}
function bonReglas_(ss) { return bonReglasDe_(rvTabla_(ss, BON_REG_TAB, BON_REG_HEADERS.length)); }
/** Pure: Bonos faltas rows → active faults, oldest first */
function bonFaltasDe_(rows) {
  return (rows || []).filter(r => r[0] && !yes_(r[11])).map(r => ({ id: String(r[0]), f: r[2] instanceof Date ? ymd_(r[2]) : rvText_(r[2]).slice(0, 10), p: rvText_(r[3]), t: String(r[4]), d: rvText_(r[5]), g: yes_(r[6]), av: rvText_(r[7]), it: rvText_(r[8]), rid: String(r[9] || ''), por: String(r[10] || ''), cid: String(r[14] || '') }))
    .sort((a, b) => a.f.localeCompare(b.f) || a.id.localeCompare(b.id));
}
/** Pure: % lost by a person in a month (client copy: bonPct) */
function bonPct_(faltas, regla) { return !faltas.length ? 0 : Math.max(faltas.some(x => x.g) ? regla.fg : 0, faltas.length > 1 ? regla.f2 : regla.f1); }
/** Small summary read by getData without touching the tabs: BON_REGLAS {r: rules}, BON_FALTAS {yyyy-MM: {person: %}} */
function bonResumir_(ss) {
  const reglas = bonReglas_(ss), por = {}, out = {}, desde = addDays_(today_(), -100).slice(0, 7);
  bonFaltasDe_(rvTabla_(ss, BON_FAL_TAB, BON_FAL_HEADERS.length)).forEach(x => { const m = x.f.slice(0, 7); if (m < desde) return; por[m] = por[m] || {}; (por[m][x.p] = por[m][x.p] || []).push(x); });
  Object.keys(por).forEach(m => { const r = bonReglaDe_(reglas, m); out[m] = {}; Object.keys(por[m]).forEach(p => { out[m][p] = bonPct_(por[m][p], r); }); });
  PropertiesService.getScriptProperties().setProperties({ BON_REGLAS: JSON.stringify({ r: reglas.slice(-24) }), BON_FALTAS: JSON.stringify(out) });
}
/** Only the people of Config `bono_faltas` (owner: Omri and Jesús) mark or remove a fault */
function bonPuede_(cfg, u) { return conteoLista_(cfg.bono_faltas).some(n => norm_(n) === norm_(u.nombre)); }
function bonAuth_(pin) { const u = auth_(pin, 'reviews'); if (u.puesto === 'comercial') throw new Error('No disponible para tu puesto'); return u; }
function getBonos(pin, mes, opts) {
  const u = bonAuth_(pin), today = today_(), m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || '')) ? String(mes) : today.slice(0, 7);
  return Object.assign({}, repCached_('bon', [m], opts, () => {
    const ss = ss_(), cfg = readConfig_(ss), all = rvRows_(ss).filter(o => o.f.slice(0, 7) === m);
    const crew = rvCrew_(rvTabla_(ss, 'Tripulación', CREW_HEADERS.length), today);
    return { ok: true, mes: m, pdesde: String(cfg.review_desde || '2027-01-01'), regla: bonReglaDe_(bonReglas_(ss), m, rvPagos_(cfg)), quien: conteoLista_(cfg.bono_faltas), equipo: rvEquipo_(crew.recientes, rvUsuarios_(ss)),
      rows: all.filter(o => rvContada_(o) && o.per.length).sort((a, b) => (b.f + b.id).localeCompare(a.f + a.id)).map(o => ({ id: o.id, s: o.s, f: o.f, tx: (o.tx || o.ti).slice(0, 160), per: o.per })),
      marcar: all.filter(o => !o.c && rvPagable_(o.st, o.s) && o.du.length).length,
      faltas: bonFaltasDe_(rvTabla_(ss, BON_FAL_TAB, BON_FAL_HEADERS.length)).filter(x => x.f.slice(0, 7) === m) };
  }), { puede: bonPuede_(readConfig_(ss_()), u) });
}
/** p = {persona, tipo, fecha, det, grave, av, rid, cid} */
function addFalta(pin, p) {
  const u = bonAuth_(pin); p = p || {};
  const t = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n), persona = t(p.persona, 80), f = t(p.fecha, 10), av = t(p.av, 30), cid = cidOf_(p.cid);
  if (!persona) throw new Error('Falta la persona');
  if (!BON_TIPOS_[p.tipo]) throw new Error('Falta qué pasó');
  if (p.tipo === 'otro' && !t(p.det, 300)) throw new Error('Escribe qué pasó');
  if (!validYmd_(f) || f > today_()) throw new Error('Fecha inválida');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, BON_FAL_TAB, BON_FAL_HEADERS);
    if (!bonPuede_(readConfig_(ss), u)) throw new Error('Tu usuario no puede marcar faltas');
    const rows = rvTabla_(ss, BON_FAL_TAB, BON_FAL_HEADERS.length), ya = cid && rows.find(r => String(r[14]) === cid);
    if (ya) return { ok: true, id: String(ya[0]), dup: true };
    let item = '';
    if (av) { const s = rvTabla_(ss, 'Salidas', 6).find(r => String(r[0]) === av); if (!s) throw new Error('No encontré la salida'); item = hhmmCell_(s[5]) + ' · ' + String(s[2] || ''); }
    const at = sh.getLastRow() + 1, id = 'FB' + String(rows.reduce((m, r) => Math.max(m, Number(String(r[0]).replace(/^FB/, '')) || 0), 0) + 1).padStart(5, '0');
    sh.getRange(at, 3, 1, 8).setNumberFormat('@');
    sh.getRange(at, 1, 1, BON_FAL_HEADERS.length).setValues([[id, new Date(), f, rvSafe_(persona), p.tipo, rvSafe_(t(p.det, 300)), p.grave || p.tipo === 'nollego' ? 'sí' : '', av, rvSafe_(item), t(p.rid, 20), u.nombre, '', '', '', cid]]);
    bonResumir_(ss);
    return { ok: true, id: id };
  });
}
function anularFalta(pin, p) {
  const u = bonAuth_(pin); p = p || {};
  const motivo = String(p.motivo || '').trim().slice(0, 200);
  if (!motivo) throw new Error('Escribe el motivo');
  return withLock_(() => {
    const ss = ss_(); if (!bonPuede_(readConfig_(ss), u)) throw new Error('Tu usuario no puede quitar faltas');
    const rows = rvTabla_(ss, BON_FAL_TAB, BON_FAL_HEADERS.length), i = rows.findIndex(r => String(r[0]) === String(p.id) || (p.cid0 && String(r[14]) === String(p.cid0)));
    if (i < 0) throw new Error('No encontré la falta');
    if (yes_(rows[i][11])) return { ok: true, dup: true };
    sheetByName_(ss, BON_FAL_TAB).getRange(i + 2, 12, 1, 3).setValues([['sí', rvSafe_(motivo), u.nombre]]);
    bonResumir_(ss);
    return { ok: true };
  });
}
/** Owner + configuration code. v = any of {TA, GO, GY, VI (MXN), f1, f2, fg (%)}; the rest keeps what was in force. A month without a row follows the previous one. */
function saveBonoRegla(pin, token, mes, v) {
  const u = cfgTokenOk_(pin, token), N = { TA: 'TripAdvisor', GO: 'Google', GY: 'GetYourGuide', VI: 'Viator', f1: 'Primera falta', f2: 'Segunda falta', fg: 'Falta grave' };
  mes = String(mes || ''); v = v || {};
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Mes inválido');
  const ks = Object.keys(v).filter(k => N[k]);
  if (!ks.length) throw new Error('Nada que guardar');
  ks.forEach(k => { const n = Number(v[k]); if (v[k] === '' || !isFinite(n) || n < 0 || n > (k[0] === 'f' ? 100 : 10000)) throw new Error('Número inválido'); });
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, BON_REG_TAB, BON_REG_HEADERS), antes = bonReglaDe_(bonReglas_(ss), mes, rvPagos_(readConfig_(ss))), x = Object.assign({}, antes);
    ks.forEach(k => { x[k] = Number(v[k]); if (x[k] !== antes[k]) cfgLog_(ss, u, 'bonos', mes, N[k], 'valor', antes[k], x[k]); });
    const rows = rvTabla_(ss, BON_REG_TAB, 1), i = rows.findIndex(r => (r[0] instanceof Date ? ymd_(r[0]) : String(r[0])).slice(0, 7) === mes), at = i >= 0 ? i + 2 : sh.getLastRow() + 1;
    sh.getRange(at, 1).setNumberFormat('@');
    sh.getRange(at, 1, 1, BON_REG_HEADERS.length).setValues([[mes, x.TA, x.GO, x.GY, x.VI, x.f1, x.f2, x.fg, u.nombre, fmtTz_(new Date(), 'yyyy-MM-dd HH:mm')]]);
    bonResumir_(ss); bumpDataVer_();
    return { ok: true, regla: x };
  });
}

if (typeof module !== 'undefined') module.exports = Object.assign(module.exports || {}, {
  RVW_HEADERS, RVW_APO_HEADERS, RVW_TAB, RVW_APO_TAB, RVW_CORREO_TAB, RVW_HIS_FILE, RVW_PREGUNTAR, rvNorm_, rvSuena_, rvCerca_, rvDist_, rvSeedApodos_, rvApodoMap_, rvPersonas_, rvNombre_, rvTipo_, rvTipoItem_, rvDeps_, rvTour_, rvCuenta_, rvCalcular_,
  rvFromRow_, rvToRow_, rvNuevo_, rvBuscar_, rvFusionar_, rvApifyItem_, rvInput_, rvPagos_, rvResumen_, rvAvisosDe_, rvMesDe_, rvRows_, rvCtx_, reviewsTick_, migrateReviewsHistoria20261223_, rvReporte_, rvMesAntes_, getReviews, editReview, addReview, opinionCliente, rvHoras_, rvTourHora_, rvLink_, rvRecien_, bonReglaDe_, bonReglasDe_, bonFaltasDe_, bonPct_, getBonos, addFalta, anularFalta, saveBonoRegla, apifyEstado, apifyGuardar
});
