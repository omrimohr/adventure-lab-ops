// Round 136: Reviews (engine, intake, history import, API, client). Every review, guest and nickname case here is INVENTED; staff names are made up.
const assert = require('assert'), zlib = require('zlib'), crypto = require('crypto'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');

const M = 'Mariano Javier Cuevas Suárez', JE = 'Jesús Hernández', AR = 'Armando Jiménez Rincón', IG = 'Ignacio Gomez', IA = 'Ignacio Arceo';
const CREW = [M, JE, AR, IG, IA];
const E = loadNew().ex;
const AP = () => J(E.rvApodoMap_(E.rvSeedApodos_(CREW)));

function cacheFake() {
  const s = {};
  return { _s: s, getScriptCache: () => ({ get: k => (k in s ? s[k] : null), put: (k, v) => { s[k] = String(v); }, putAll: o => Object.assign(s, o), getAll: ks => ks.reduce((o, k) => { if (k in s) o[k] = s[k]; return o; }, {}), remove: k => { delete s[k]; }, removeAll: ks => ks.forEach(k => delete s[k]) }) };
}
function utils() {
  const p2 = n => String(n).padStart(2, '0'), blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1', SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(crypto.createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)), gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64')), getUuid: () => crypto.randomUUID()
  };
}
/** Three invented departures + users; `http(url, opt)` answers Apify */
function env(http) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), calls = [];
  fe.CacheService = cacheFake(); fe.Utilities = utils();
  fe.UrlFetchApp = { fetch: (url, opt) => { if (/s2\/favicons/.test(url)) return { getResponseCode: () => 500 }; calls.push({ url, opt }); const r = http ? http(url, opt) : null; return { getResponseCode: () => (r ? 200 : 500), getContentText: () => JSON.stringify(r) }; } };
  const G = loadGs(['Code.gs', 'app.gs', 'vendedores.gs', 'activos_seed.gs', 'activos.gs', 'fhread.gs', 'fhmcp.gs', 'reviews.gs'].map(f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8')), fe);
  const put = (name, head, rows) => { const sh = ss.insertSheet(name); sh.appendRow(head); rows.forEach(r => sh.appendRow(r)); return sh; };
  const sal = (av, date, time, item) => [av, '1', item, 'compartido', date, time];
  put('Salidas', Array.from(G.get('SAL_HEADERS')), [sal('501', '2026-12-10', '06:00', 'Sunrise Paddleboard Tour'), sal('502', '2026-12-10', '10:00', 'Shared Sailing Tour'), sal('503', '2026-12-11', '10:00', 'Shared Sailing Tour')]);
  const res = (av, guest, affiliate) => { const r = Array(19).fill(''); r[2] = 'booked'; r[3] = 'sí'; r[6] = av; r[17] = guest; r[18] = affiliate || ''; return r; };
  put('Reservas', Array(19).fill('c'), [res('501', 'Zoe Inventada', ''), res('502', 'Nadia Ficticia', 'GetYourGuide Deutschland'), res('503', 'Bruno Supuesto', '')]);
  const crew = (av, date, name) => { const r = Array(G.get('CREW_HEADERS').length).fill(''); r[0] = av; r[1] = date; r[5] = name; return r; };
  put('Tripulación', Array.from(G.get('CREW_HEADERS')), [crew('501', '2026-12-10', IG), crew('501', '2026-12-10', JE), crew('502', '2026-12-10', M), crew('502', '2026-12-10', AR), crew('503', '2026-12-11', IA)]);
  put('Config', ['Clave', 'Valor', 'Actualizado', 'Por'], [['review_desde', '2026-12-01', '', '']]); // the default is the real start (1 Jan 2027)
  G.ctx.ensureUsuarios_(ss);
  const u = ss.getSheetByName('Usuarios'); u._d.rows.splice(1);
  [['Omri', '0000', 'admin', 'sí', 'director'], ['Coral', '1111', 'admin', 'sí', 'comercial'], ['Asis', '2222', 'op', 'sí', 'asistente'], ['Coco', '3333', 'op', 'sí', 'coordinador']].forEach(r => u.appendRow(r));
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  const props = () => fe.props;
  const rows = () => J(G.ctx.rvRows_(ss));
  const api = (fn, pin, ...a) => { const r = JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text); assert.ok(r.ok !== false && !r.error, fn + ': ' + JSON.stringify(r).slice(0, 300)); return r.result !== undefined ? r.result : r; };
  const fails = (fn, pin, ...a) => { const r = JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text); assert.ok(r.ok === false || r.error, fn + ' should fail'); return String(r.error || ''); };
  const correo = rs => { const sh = ss.getSheetByName('Reviews correo') || put('Reviews correo', ['Mensaje ID', 'N', 'Recibido', 'Sitio', 'Tour', 'Título', 'Estrellas', 'Autor', 'Texto', 'Ref', 'Procesado'], []); rs.forEach(r => sh.appendRow(r)); };
  return { ss, fe, G, calls, props, rows, api, fails, correo };
}
const at = s => Date.parse(s + '-05:00'); // Cancún wall clock

test('round136: names — nicknames, misspellings asked (never guessed), surname decides between two with one first name', () => {
  const r = J(E.rvPersonas_('Thanks to Mariano and Jesus, a great morning', AP(), CREW));
  assert.deepStrictEqual(r, { personas: [M, JE], dudas: [] });
  const d = J(E.rvPersonas_('Our guide Hernando was lovely', AP(), CREW));
  assert.deepStrictEqual(d.personas, []); assert.strictEqual(d.dudas[0].sugerido, AR);
  assert.deepStrictEqual(J(E.rvPersonas_('Ignacio Arceo took care of us', AP(), CREW)).personas, [IA]);
  assert.deepStrictEqual(J(E.rvPersonas_('un recorrido muy bonito por la laguna', AP(), CREW)), { personas: [], dudas: [] });
  assert.strictEqual(J(E.rvPersonas_('Gracias Marriano!', AP(), CREW)).dudas[0].sugerido, M, 'one letter too many');
  const ap = AP(); ap.hernando = '-';
  assert.deepStrictEqual(J(E.rvPersonas_('Hernando was lovely', ap, CREW)), { personas: [], dudas: [] }, '«no es nadie» is remembered');
});
test('round136: departures — guest name, then the crew named, several = ask; GetYourGuide by its tour date; counted only with names, no doubt and 5 stars', () => {
  const v = env(), deps = v.G.ctx.rvCtx_(v.ss, '2026-12-23', '2026-12-01', false).deps;
  const t = o => J(E.rvTour_(Object.assign({ s: 'TA', f: '2026-12-12', au: '', txt: '', ft: '', personas: [] }, o), deps));
  assert.deepStrictEqual(t({ au: 'Zoe I' }), { av: '501', como: 'nombre', posibles: [] });
  assert.deepStrictEqual(t({ txt: 'paddle sunrise', personas: [IG] }), { av: '501', como: 'equipo', posibles: [] });
  assert.deepStrictEqual(t({ s: 'GY', ft: '2026-12-10', au: 'Nadia' }), { av: '502', como: 'nombre', posibles: [] });
  assert.deepStrictEqual(t({ s: 'GY', ft: '2026-12-10', au: 'GetYourGuide', txt: 'paddle' }).av, '502', 'a booking from GetYourGuide goes first');
  assert.deepStrictEqual(t({ txt: 'sailing', personas: ['David'] }).posibles, []);
  assert.deepStrictEqual(t({ au: 'Nadie X' }), { av: '', como: '', posibles: [] });
  assert.strictEqual(E.rvCuenta_([M], [], '5'), 'auto'); assert.strictEqual(E.rvCuenta_([M], [], ''), '', 'unknown stars: a person marks it');
  ['4', '3', '1-2'].forEach(st => assert.strictEqual(E.rvCuenta_([M], [], st), ''));
  assert.strictEqual(E.rvCuenta_([M], [{ palabra: 'x' }], '5'), ''); assert.strictEqual(E.rvCuenta_([], [], '5'), '');
});
test('round136: two crew with one first name — both are candidates, the tour decides who; a surname settles it', () => {
  const v = env(), ctx = v.G.ctx.rvCtx_(v.ss, '2026-12-23', '2026-12-01', false);
  const calc = tx => { const o = { s: 'TA', f: '2026-12-11', st: '5', au: '', ti: '', tx, to: '', ft: '', por: '' }; v.G.ctx.rvCalcular_(o, ctx, true); return J({ per: o.per, av: o.av, pos: o.pos }); };
  assert.deepStrictEqual(calc('Ignacio was great'), { per: [IG], av: '', pos: ['503', '501'] }, 'either Ignacio: ask');
  assert.deepStrictEqual(calc('Ignacio was great sailing'), { per: [IA], av: '503', pos: [] }, 'only Arceo sailed');
  assert.deepStrictEqual(calc('Igna was great on the paddle board'), { per: [IG], av: '501', pos: [] });
  assert.deepStrictEqual(calc('Ignacio Arceo was great'), { per: [IA], av: '503', pos: [] });
});
test('round136: the same review from the history, the e-mail and Apify is one row; two TripAdvisor ids are two', () => {
  const a = { row: 2, id: 'RV000001', s: 'TA', ref: '', f: '2026-12-10', st: '5', au: '', ti: 'Wonderful morning', tx: '', to: '', ft: '', orig: 'correo' };
  const x = { s: 'TA', ref: '900001', f: '2026-12-09', st: '5', au: 'Zoe I', ti: 'Wonderful morning', tx: 'A long invented text about the lagoon tour', to: '', ft: '' };
  assert.strictEqual(E.rvBuscar_([a], x), a);
  assert.ok(E.rvFusionar_(a, x)); assert.deepStrictEqual([a.ref, a.tx, a.au], ['900001', x.tx, 'Zoe I']);
  assert.strictEqual(E.rvBuscar_([a], Object.assign({}, x, { ref: '900002' })), null);
  assert.strictEqual(E.rvBuscar_([a], x, { RV000001: 1 }), null);
  assert.strictEqual(E.rvApifyItem_('GO', { reviewId: 'g1', publishedAtDate: '2026-12-10T02:00:00Z', stars: 4, name: 'Bruno S' }).f, '2026-12-09', 'Cancún date');
  assert.strictEqual(E.rvApifyItem_('TA', { id: 5 }), null);
});
test('round136: 15-min intake — e-mail rows become reviews once, Apify fills the cut texts (token only in the header), a person\'s choice is kept', () => {
  let run = 0;
  const v = env(url => {
    if (/acts\//.test(url)) { run++; return { data: { id: 'r' + run, defaultDatasetId: 'd' + run } }; }
    if (/actor-runs/.test(url)) return { data: { status: 'SUCCEEDED' } };
    if (/datasets\/d1/.test(url)) return [{ id: 900001, publishedDate: '2026-12-10', rating: 5, user: { name: 'Zoe I' }, title: 'Wonderful morning', text: 'Mariano and Jesus made it special for us', url: 'https://x/-r900001-Sunrise_Paddle-Bacalar' }];
    return [];
  });
  v.fe.props.APIFY_TOKEN = 'invented_token_not_real_123456';
  v.correo([['m1', 1, '2026-12-10 12:00', 'TA', 'Sunrise Paddleboard Tour', 'Wonderful morning', '5', '', '', '', ''], ['m2', 1, '2026-12-10 13:00', 'GY', 'Shared Sailing Tour', '', '2', 'Nadia', 'Not what we expected', '777', '']]);
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:00:00'));
  let R = v.rows();
  assert.strictEqual(R.length, 2); assert.deepStrictEqual(R.map(o => o.orig), ['correo', 'correo']);
  assert.deepStrictEqual([R[1].av, R[1].c], ['', ''], 'no name of ours and no full guest name: no tour guessed; 2 stars never counts by itself');
  assert.ok(JSON.parse(v.fe.props.RVW_AVISOS).malas.length === 1);
  assert.ok(v.ss.getSheetByName('Reviews correo')._d.rows.slice(1).every(r => r[10]), 'marked processed');
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:15:00'));
  R = v.rows();
  assert.strictEqual(R.length, 2, 'no duplicates');
  assert.deepStrictEqual([R[0].orig, R[0].ref, R[0].per, R[0].c, R[0].av], ['apify', '900001', [M, JE], 'auto', '501']);
  assert.ok(v.calls.length && v.calls.every(c => c.url.indexOf('invented_token') < 0 && c.opt.headers.Authorization === 'Bearer invented_token_not_real_123456'));
  assert.strictEqual(run, 1, 'one search per 20 h');
  const month = JSON.parse(v.fe.props.RVW_MES)['2026-12'];
  assert.deepStrictEqual(month[M], { n: 1, s: { TA: 0.5 } }, 'two people share the review');
  // corrected by hand: the next pass leaves it alone
  v.api('editReview', '1111', { id: R[0].id, personas: [AR], cuenta: 'sí', cid: 'c1' });
  delete v.fe.props.RVW_RECALC;
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-11T14:00:00'));
  assert.deepStrictEqual([v.rows()[0].per, v.rows()[0].c, v.rows()[0].por], [[AR], 'sí', 'Coral']);
});
test('round136: an Apify error is logged without the token and nothing is lost', () => {
  const v = env(() => null);
  v.fe.props.APIFY_TOKEN = 'invented_token_not_real_123456';
  v.correo([['m1', 1, '2026-12-10 12:00', 'GO', '', '', '5', 'Bruno Supuesto', '', 'abc', '']]);
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:00:00'));
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:15:00'));
  assert.strictEqual(v.rows().length, 1); assert.strictEqual(v.calls.length, 1);
  const err = JSON.stringify(v.ss.getSheetByName('Errores')._d.rows);
  assert.ok(/Apify GO/.test(err) && err.indexOf('invented_token') < 0);
  assert.ok(JSON.parse(v.fe.props.RVW_PEND).GO, 'asked again later');
});
test('round136: history file — imported once, joined with what the e-mails already brought, formulas neutralised', () => {
  const v = env();
  v.correo([['m1', 1, '2026-12-10 12:00', 'TA', '', 'Wonderful morning', '5', '', '', '', '']]);
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:00:00'));
  const datos = [['TA', '900001', '2026-12-10', 5, 'Zoe I', 'Wonderful morning', 'Thanks Mariano', '', ''], ['GO', 'g1', '2025-03-01', 5, '=cmd', '', 'Armando was great', '', ''], ['XX', '', 'bad', 1, '', '', '', '', '']];
  const r = J(v.G.ex.migrateReviewsHistoria20261223_(v.ss, { datos }));
  assert.deepStrictEqual(r, { nuevas: 1, unidas: 1 });
  const R = v.rows();
  assert.deepStrictEqual([R[0].orig, R[0].ref, R[0].per], ['historia', '900001', [M]]);
  assert.deepStrictEqual([R[1].per, R[1].av, R[1].au], [[AR], '', '=cmd']);
  assert.strictEqual(v.ss.getSheetByName('Reviews')._d.rows[2][5], "'=cmd");
  assert.deepStrictEqual(J(v.G.ex.migrateReviewsHistoria20261223_(v.ss, { datos })), { ya: true });
  const w = env(); w.fe.DriveApp.getFilesByName = () => ({ hasNext: () => false });
  assert.deepStrictEqual(J(w.G.ex.migrateReviewsHistoria20261223_(w.ss)), { falta: true });
  w.fe.DriveApp.getFilesByName = () => { const b = w.G.ctx.Utilities.gzip(w.G.ctx.Utilities.newBlob(JSON.stringify(datos))); b.setContentType = () => {}; let n = 1; return { hasNext: () => n-- > 0, next: () => ({ getBlob: () => b }) }; };
  assert.strictEqual(J(w.G.ex.migrateReviewsHistoria20261223_(w.ss)).nuevas, 2);
});
const DATOS = [['TA', '900001', '2026-12-10', 5, 'Zoe I', 'Sunrise', 'Mariano and Jesus were great', '', ''], ['GO', 'g1', '2026-12-11', 5, 'Bruno Supuesto', '', 'Hernando was lovely', '', ''],
  ['GY', '777', '2026-12-11', 2, 'Nadia', '', 'Too short', '', '2026-12-10'], ['GO', 'g2', '2026-12-12', 5, 'Alguien', '', 'Hernando again', '', ''], ['VI', '', '2026-11-15', 4, 'Otra', '', 'Armando was fine', '', '']];
function seeded() { const v = env(); v.G.ex.migrateReviewsHistoria20261223_(v.ss, { datos: DATOS }); return v; }
test('round136: getReviews — permission, money hidden from Comercial, sites, people and the money of the month', () => {
  const v = seeded(), d = v.api('getReviews', '0000', '2026-12-01', '2026-12-31');
  assert.strictEqual(d.rows.length, 4); assert.strictEqual(d.total.n, 4); assert.strictEqual(d.total.malas, 1); assert.strictEqual(d.dinero, true); assert.strictEqual(d.pagos.TA, 50);
  assert.strictEqual(d.sitios.find(s => s.s === 'VI').prev, 1);
  const p = n => d.personas.find(x => x.n === n);
  assert.deepStrictEqual([p(M).k, p(M).mxn, p(AR).k, p(AR).pend, p(AR).mxn], [1, 25, 2, 2, 0]);
  const c = v.api('getReviews', '1111', '2026-12-01', '2026-12-31');
  assert.strictEqual(c.dinero, false); assert.ok(!c.pagos && c.personas.every(x => !('mxn' in x)));
  assert.ok(/no puede/.test(v.fails('getReviews', '2222', '2026-12-01', '2026-12-31')));
});
test('round136: editReview — a remembered nickname fixes the others, «no cuenta», another tour, bad input', () => {
  const v = seeded(), id = t => v.rows().find(o => o.tx.indexOf(t) >= 0).id;
  v.api('editReview', '3333', { id: id('Hernando was'), apodos: [{ palabra: 'Hernando', persona: AR }], cid: 'c1' });
  const R = v.rows(), a = R.find(o => /Hernando was/.test(o.tx)), b = R.find(o => /Hernando again/.test(o.tx));
  assert.deepStrictEqual([a.per, a.du, a.c, a.por], [[AR], [], 'auto', 'Coco']); assert.deepStrictEqual([b.per, b.du, b.c, b.por], [[AR], [], 'auto', '']);
  assert.strictEqual(v.ss.getSheetByName('Reviews apodos')._d.rows.filter(r => r[0] === 'hernando').length, 1);
  v.api('editReview', '0000', { id: a.id, cuenta: 'no', cid: 'c2' });
  assert.strictEqual(v.rows().find(o => o.id === a.id).c, 'no');
  v.api('editReview', '0000', { id: a.id, av: '502', cid: 'c3' });
  assert.deepStrictEqual([v.rows().find(o => o.id === a.id).av, v.rows().find(o => o.id === a.id).como], ['502', 'manual']);
  assert.ok(/salida/.test(v.fails('editReview', '0000', { id: a.id, av: '999' })));
  assert.ok(/review/.test(v.fails('editReview', '0000', { id: 'nope' })));
  assert.ok(/inválida/.test(v.fails('editReview', '0000', { id: a.id, cuenta: 'quizás' })));
  v.fails('editReview', '2222', { id: a.id, cuenta: 'sí' });
});
test('round136: bell and month money from the stored summaries, prices from Configuración avanzada', () => {
  const r = E.rvResumen_([{ s: 'TA', f: '2026-12-20', st: '1', per: [], du: [], c: '', tx: 'x', por: '', orig: 'correo', id: 'RV1' }, { s: 'TA', f: '2026-12-18', st: '5', per: [], du: [{}], c: '', tx: '', por: '', orig: 'correo', id: 'RV2' },
    { s: 'GY', f: '2026-12-18', st: '5', per: [M, JE], du: [], c: 'auto', tx: 'y', por: '', orig: 'correo', id: 'RV3' }], '2026-12-01', '2026-12-23');
  const json = JSON.stringify(r.avisos), t = J(E.rvAvisosDe_(json, '2026-12-23', true));
  assert.deepStrictEqual(t.map(x => x.texto), ['1 review por marcar', 'Review mala: TripAdvisor · 20 dic', '1 review de TripAdvisor sin texto']);
  assert.strictEqual(J(E.rvAvisosDe_(json, '2026-12-23', false)).length, 2);
  assert.strictEqual(J(E.rvAvisosDe_(json, '2027-01-20', false)).length, 1, 'an old bad review stops ringing');
  assert.deepStrictEqual(J(E.rvAvisosDe_('', '2026-12-23', true)), []);
  assert.deepStrictEqual(J(E.rvMesDe_(JSON.stringify(r.mes), { review_pago_gy: '80' }))['2026-12'][M], { n: 1, mxn: 40 });
  const v = seeded();
  const g = pin => v.api('getData', pin, '', '');
  assert.ok(g('0000').salud.some(s => s.tipo === 'reviews')); assert.ok(g('0000').rvMes['2026-12'][M]);
  assert.ok(g('1111').salud.some(s => s.tipo === 'reviews') && !g('1111').rvMes);
  assert.ok(!g('2222').salud.some(s => /^review/.test(s.tipo)) && !g('2222').rvMes);
});
test('round136: Apify key — owner + code, stored only when Apify accepts it, never sent back or logged', () => {
  const v = env(url => (/users\/me/.test(url) ? { data: {} } : null));
  v.fe.CacheService.getScriptCache().put('cfgtok:t', 'Omri');
  const key = 'invented_key_not_real_abcdefgh';
  assert.ok(/vencida/.test(v.fails('apifyGuardar', '0000', 'no', key)));
  assert.ok(/no parece/.test(v.fails('apifyGuardar', '0000', 't', 'short')));
  const r = v.api('apifyGuardar', '0000', 't', 'Bearer ' + key);
  assert.strictEqual(v.fe.props.APIFY_TOKEN, key); assert.ok(JSON.stringify(r).indexOf(key) < 0);
  assert.strictEqual(v.api('apifyEstado', '0000', 't').key, true);
  assert.ok(v.ss._sheets && JSON.stringify(Object.values(v.ss._sheets).map(s => s._d.rows)).indexOf(key) < 0, 'not in any tab');
  v.api('apifyGuardar', '0000', 't', ''); assert.ok(!('APIFY_TOKEN' in v.fe.props));
  const w = env(() => null); w.fe.CacheService.getScriptCache().put('cfgtok:t', 'Omri');
  assert.ok(/no aceptó/.test(w.fails('apifyGuardar', '0000', 't', key))); assert.ok(!('APIFY_TOKEN' in w.fe.props));
});

const client = () => {
  const src = html.slice(html.indexOf('// ==RVW-BEGIN=='), html.indexOf('// ==RVW-END=='));
  const sandbox = { dmon: d => d, pl: (n, a, b) => n + ' ' + (n === 1 ? a : b) };
  return vm.runInNewContext(src + ';({rvPersonas,rvLocal,rvPend,rvWho,rvThird,rvContada,rvFilter,rvStats})', sandbox);
};
test('round136: client counts people exactly like the server, also after an optimistic change', () => {
  const v = seeded(), C = client(), d = v.api('getReviews', '0000', '2026-12-01', '2026-12-31');
  assert.deepStrictEqual(J(C.rvPersonas(d.rows, d.pagos, d.pdesde, true)), d.personas);
  const r = d.rows.find(x => /Hernando was/.test(x.tx)), p = { id: r.id, apodos: [{ palabra: 'Hernando', persona: AR }], cid: 'c1' };
  C.rvLocal(d, p); C.rvLocal(d, p);
  v.api('editReview', '0000', p);
  const after = v.api('getReviews', '0000', '2026-12-01', '2026-12-31');
  assert.deepStrictEqual(J(C.rvPersonas(d.rows, d.pagos, d.pdesde, true)), after.personas);
  assert.deepStrictEqual(d.rows.map(x => [x.id, x.per, x.c]), after.rows.map(x => [x.id, x.per, x.c]));
  assert.strictEqual(C.rvPend([{ tipo: 'reviews', texto: '3 reviews por marcar' }, { tipo: 'x', texto: '9' }]), 3);
});
test('round136: client wiring — Más row, screens, bell, queue, Eventuales, key field, version', () => {
  ["data-view','reviews'", 'V.reviews=', 'rvOpen', "fn==='editReview'", "rvEvGroup(name)", 'data-apify', "editReview:['getReviews','getBonos']", "['reviews','Reviews']"].forEach(s => {
    if (s === "data-view','reviews'") return assert.ok(/data-view="reviews"|row\('reviews'|'reviews',/.test(html));
    assert.ok(html.indexOf(s) >= 0, s);
  });
  const sw = fs.readFileSync(path.join(__dirname, '..', 'docs/sw.js'), 'utf8');
  assert.strictEqual(/al-ops-(v\d+)/.exec(sw)[1], /APP_VER='(v\d+)'/.exec(html)[1]);
});
test('round136: an old mail does not block the search for the recent ones', () => {
  const v = env(() => null);
  v.fe.props.APIFY_TOKEN = 'invented_token_not_real_123456';
  v.correo([['m1', 1, '2026-11-05 12:00', 'TA', '', 'An old title here', '5', '', '', '', ''], ['m2', 1, '2026-12-09 12:00', 'TA', '', 'A recent title', '5', '', '', '', '']]);
  v.G.ex.reviewsTick_(v.ss, 40000, at('2026-12-10T14:00:00'));
  assert.strictEqual(JSON.parse(v.fe.props.RVW_PEND).TA, '2026-12-09'); assert.strictEqual(v.calls.length, 1);
  assert.strictEqual(JSON.parse(v.calls[0].opt.payload).lastReviewDate, '2026-12-08');
});
test('round137: only 5 stars are paid; 4 stars is not bad, it is shown to look at', () => {
  const row = (st, x) => Object.assign({ s: 'TA', f: '2026-12-20', st: st, per: [M], du: [], c: 'auto', tx: 'x', por: '', orig: 'correo', id: 'RV' + st }, x);
  const r = E.rvResumen_([row('5'), row('4'), row('4', { id: 'b', c: 'sí', por: 'Coco' }), row('3', { c: '' }), row('4', { id: 'c', c: '', du: [{}], por: 'Coco' })], '2026-12-01', '2026-12-23');
  assert.strictEqual(r.mes['2026-12'][M].n, 1); assert.strictEqual(r.avisos.marcar, 0);
  assert.deepStrictEqual(J(E.rvAvisosDe_(JSON.stringify(r.avisos), '2026-12-23', false)).map(x => x.texto).sort(), ['Review de 4 estrellas: TripAdvisor · 20 dic', 'Review mala: TripAdvisor · 20 dic']);
  const C = client(), rows = [row('5'), row('4'), row('4', { c: 'sí' })];
  assert.deepStrictEqual(J(C.rvPersonas(rows, { TA: 50 }, '2026-12-01', true)), [{ n: M, k: 3, pend: 0, mxn: 50 }]);
  assert.deepStrictEqual([C.rvContada(rows[0]), C.rvContada(rows[1])], [true, false]);
  const s = J(C.rvStats(rows)); assert.deepStrictEqual([s.malas, s.c4], [0, 2]);
  const v = env(); v.G.ex.migrateReviewsHistoria20261223_(v.ss, { datos: [['TA', '9', '2026-12-10', 4, 'Zoe I', '', 'Mariano was fine', '', '']] });
  const d = v.api('getReviews', '0000', '2026-12-01', '2026-12-31');
  assert.deepStrictEqual([d.personas[0].k, d.personas[0].pend, d.personas[0].mxn, d.total.malas, d.total.c4], [1, 0, 0, 0, 1]);
});

test('round138: site icons are downloaded once by the server and travel with getReviews', () => {
  const v = env(), P = {}, urls = [], G = v.G;
  const props = { getProperty: k => (k in P ? P[k] : null), setProperty: (k, x) => { P[k] = String(x); } };
  const resp = (type, n) => ({ getResponseCode: () => 200, getBlob: () => ({ getContentType: () => type, getBytes: () => Array(n).fill(1) }) });
  G.ctx.UrlFetchApp = { fetch: u => { urls.push(u); return /tripadvisor/.test(u) ? resp('image/png', /sz=64/.test(u) ? 9000 : 900) : /viator/.test(u) ? resp('text/html', 50) : resp('image/png', 500); } };
  assert.strictEqual(G.ctx.rvLogosBajar_(props, '2026-12-24'), 3);
  assert.ok(P.RVW_LOGO_TA.length < 8500 && /^data:image\/png;base64,/.test(P.RVW_LOGO_GY)); assert.ok(!P.RVW_LOGO_VI, 'not an image');
  const n = urls.length; G.ctx.rvLogosBajar_(props, '2026-12-24'); assert.strictEqual(urls.length, n, 'once a day at most');
  G.ctx.rvLogosBajar_(props, '2026-12-25'); assert.ok(urls.slice(n).every(u => /viator/.test(u)), 'only the missing one');
  assert.deepStrictEqual(Object.keys(J(G.ctx.rvLogos_(props))).sort(), ['GO', 'GY', 'TA']);
  G.ctx.UrlFetchApp = { fetch: () => { throw new Error('x'); } }; assert.strictEqual(G.ctx.rvLogosBajar_(props, '2026-12-26'), 0);
  assert.ok('logos' in v.api('getReviews', '0000', '2026-12-01', '2026-12-31'));
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
  assert.ok(!/s2\/favicons/.test(html), 'the phone never loads the icons from the internet');
});
module.exports = { env };
