// Round 145: incident «Revisada», daily backup, tabs without header row
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test, loadNew, fakeSpreadsheet, fakeEnv, J } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const P = loadNew().ex, T = Date.parse('2026-12-25T11:20:00Z'), H = 3600000; // 06:20 Cancún
test('round145: backup is due once per Cancún day, 3 tries', () => {
  const u = o => P.respaldoUlt_(JSON.stringify(o));
  assert.ok(P.respaldoToca_(P.respaldoUlt_(''), T)); assert.ok(P.respaldoToca_(u({ ok: '2026-12-24T11:20:00Z', dia: '2026-12-24', n: 1 }), T));
  assert.ok(!P.respaldoToca_(u({ ok: '2026-12-25T11:15:00Z', dia: '2026-12-25', n: 1 }), T));
  assert.ok(P.respaldoToca_(u({ dia: '2026-12-25', n: 2, err: 'x' }), T)); assert.ok(!P.respaldoToca_(u({ dia: '2026-12-25', n: 3, err: 'x' }), T));
});
test('round145: only old own copies are trashed; the first of each month stays 12 months', () => {
  const n = ['Ops DB 2025-11-01', 'Ops DB 2026-10-01', 'Ops DB 2026-10-02', 'Ops DB 2026-11-24', 'Ops DB 2026-11-25', 'Ops DB 2026-12-25', 'Ops DB copia de Omri', 'Factura.pdf', 'Ops DB 2026-10-02 (1)'];
  assert.deepStrictEqual(J(P.respaldoBorrar_(n, '2026-12-25')), ['Ops DB 2025-11-01', 'Ops DB 2026-10-02', 'Ops DB 2026-11-25'].filter(x => x !== 'Ops DB 2026-11-25'));
});
test('round145: warning after 2 days without a copy, none before the first try', () => {
  assert.strictEqual(P.respaldoAviso_('', T), null);
  assert.strictEqual(P.respaldoAviso_(JSON.stringify({ ok: new Date(T - 30 * H).toISOString() }), T), null);
  assert.strictEqual(P.respaldoAviso_(JSON.stringify({ ok: new Date(T - 75 * H).toISOString() }), T).texto, 'Sin respaldo de los datos desde hace 3 días');
  assert.ok(P.respaldoAviso_(JSON.stringify({ err: 'x' }), T));
});
function drive() {
  const files = [], it = l => { let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; };
  const folder = { getFilesByName: n => it(files.filter(f => f.n === n && !f.t)), getFiles: () => it(files.filter(f => !f.t)) };
  const D = { files, made: 0, fail: '', getFoldersByName: () => it(D.made ? [folder] : []), createFolder: () => { D.made++; return folder; }, getFileById: id => ({ makeCopy: n => { if (D.fail) throw new Error(D.fail); D.add(n, id); } }) };
  D.add = (n, id) => { const f = { n, id, t: false, getName: () => n, setTrashed: v => { f.t = v; } }; files.push(f); };
  return D;
}
test('round145: respaldoTick_ copies once, prunes, retries after an error and never throws', () => {
  const ss = fakeSpreadsheet({}), fe = fakeEnv(ss), D = drive(); fe.DriveApp = D; const G = loadNew(fe).ex;
  D.add('Ops DB 2026-10-02', 'old'); D.made = 1; D.fail = 'Service error: Drive';
  assert.deepStrictEqual(J(G.respaldoTick_(ss, T, T)), { ok: false }); assert.ok(!P.respaldoUlt_(fe.props.BK_ULT).ok);
  D.fail = ''; const r = G.respaldoTick_(ss, T + H, T + H);
  assert.ok(r.ok); assert.deepStrictEqual(D.files.map(f => [f.n, f.id, f.t]), [['Ops DB 2026-10-02', 'old', false], ['Ops DB 2026-12-25', 'fake-ss-id', false]], 'first copy of October stays');
  assert.deepStrictEqual(J(G.respaldoTick_(ss, T + 2 * H, T + 2 * H)), { omitido: true });
  assert.deepStrictEqual(J(G.respaldoTick_(ss, T + 24 * H - 130000, T + 24 * H)), { omitido: true }, 'late in the run: next one');
});
test('round145: header repair keeps the hidden row, annuls the duplicate, runs once', () => {
  const ss = fakeSpreadsheet({}), fe = fakeEnv(ss), G = loadNew(fe).ex, C = G;
  const row = (id, ref, res) => [id, new Date(), 'fareharbor', '1', '2026-12-19', 'Tour', 'no show', '[]', 'FareHarbor', res, '', '', 'pendiente', '', '', '', '', ref, '', ''];
  const i = ss.insertSheet('Incidencias'); i.appendRow(row('A', '9|1', '').concat(['Correctivo ID', 'Barco dañado'])); i.appendRow(row('B', '9|1', 'x').concat(['', ''])); i.appendRow(row('C', '', '').concat(['CO1', 'Huracán']));
  const e = ss.insertSheet('Estimados'); e._d.rows = [[], ['2026-11-30', 'gas_ponton', 4]];
  const r = C.cabecerasR145_(ss); assert.deepStrictEqual(J(r), { inc: 'insertada', ren: '', est: 'escrita' });
  assert.deepStrictEqual(i._d.rows.map(x => x[0]), ['ID', 'A', 'B', 'C']); assert.strictEqual(i._d.rows[1][15], 'sí'); assert.strictEqual(i._d.rows[1][20], ''); assert.strictEqual(i._d.rows[3][20], 'CO1');
  assert.deepStrictEqual(J(e._d.rows.map(x => x[0])), ['Semana', '2026-11-30']); assert.strictEqual(C.cabecerasR145_(ss), null);
  assert.deepStrictEqual(J(G.incidenciasFromRows_(i._d.rows.slice(1), '2026-12-24')).map(x => x.id), ['B', 'C']);
});
test('round145: «Revisada» clears red without person, resolution or cost, and can be undone', () => {
  const f = new Function(html.match(/const incSinRevisar=[^\n]+/)[0] + ';return incSinRevisar')();
  const x = { personas: [], resolucion: '', costo: null, estado: 'pendiente' };
  assert.ok(f(x)); assert.ok(!f(Object.assign({}, x, { estado: 'resuelta' })));
  assert.ok(/data-increv="\$\{esc\(x\.id\)\}\|0">Deshacer/.test(html));
  const G = P, u = { nombre: 'Jesus', puesto: 'coordinador' }, inc = e => [{ id: 'A', origen: 'fareharbor', personas: [], resolucion: '', costo: null, estado: e, item: 'T' }];
  assert.strictEqual(G.equipoAvisos_(u, [], inc('pendiente')).length, 1); assert.strictEqual(G.equipoAvisos_(u, [], inc('resuelta')).length, 0);
});
test('round145: buttons inside the FareHarbor sheets are handled before the sheet layer', () => {
  const capa = html.indexOf('// Sheet layer');
  ['[data-fhmdel]', '[data-fhlgen]'].forEach(k => { const i = html.indexOf("on('" + k + "')"); assert.ok(i > 0 && i < capa, k); assert.strictEqual(html.split("on('" + k + "')").length, 2, k); });
});
