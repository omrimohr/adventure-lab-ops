// Round 76c: UI trims (no "Renovar documentación", no Importado / Impreso / Subido) + one-time Monday file import into Drive (fake UrlFetchApp / Drive).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), act = read('apps-script/activos.gs'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const E = loadNew().ex;
const ui = html.slice(html.indexOf('activos(){'), html.indexOf('sreport(){')) + html.slice(html.indexOf('// ===== Activos (ronda 75)'), html.indexOf('// ===== Estimados (solo admin'));

test('round 76c: no "Renovar documentación" / "por renovar" / "Documentación al día"; header "N con documento vencido"', () => {
  assert.ok(!/Renovar documentación|por renovar|Documentación al día/.test(html));
  assert.ok(/con documento vencido/.test(html));
});
test('round 76c: no Importado / Impreso en el barco / Subido in the Activos UI, upload no longer sends impreso', () => {
  assert.ok(!/Importado|Impreso en el barco|Subido |v\.subido|\.impreso/.test(ui));
  assert.ok(!/impreso:au\./.test(html));
});
test('round 76c: departure order = FareHarbor hint, 12px gap, orange document line', () => {
  const i = html.indexOf("if(hintOk)h+='<div class=\"crewhint hintt\">"), j = html.indexOf("actNdInfo(d,ACT_ND).forEach");
  assert.ok(i > 0 && j > i, 'hint first');
  assert.ok(/margin-top:12px/.test(html.slice(j, j + 300)));
});
test('round 76c: status reason is the full document name ("Certificado de seguridad vencido")', () => {
  assert.strictEqual(E.actCorto_('Certificado nacional de seguridad'), 'Certificado de seguridad');
});

// ---------- Monday import ----------
const mk = (id, files, o) => Object.assign({ id: 'DA-' + id, ix: +id, activoId: 'A1', documento: 'Permiso náutico', vence: '2027-01-01', noVence: false, url: '', archMonday: { doc: 'x', files: files } }, o || {});
test('actFilesPlan_: only files not in Drive yet, tries cap, rows without files ignored', () => {
  const v = [mk(1, [{ name: 'a.pdf', assetId: 11 }, { name: 'b.jpg', assetId: 12 }]), mk(2, []), mk(3, [{ name: 'c.pdf', assetId: 13 }], { archMonday: { files: [{ name: 'c.pdf', assetId: 13 }], driveUrls: { 13: 'u' } } }), mk(4, [{ name: 'd.pdf', assetId: 14 }]), { id: 'X', ix: 9, archMonday: null }];
  const p = J(E.actFilesPlan_(v, { 12: 3, 14: 1 }));
  assert.deepStrictEqual(p.jobs.map(j => [j.id, j.row, j.files.map(f => f.assetId)]), [['DA-1', 3, ['11']], ['DA-4', 6, ['14']]]);
  assert.strictEqual(p.exhaustos, 1);
});
test('actFilesNombre_ / Ext_: like uploads, 2nd file gets _2', () => {
  const job = { documento: 'Permiso náutico', vence: '2027-01-01', noVence: false };
  assert.strictEqual(E.actFilesNombre_('Barracuda', job, { idx: 0 }, 'pdf'), 'Barracuda_Permiso_náutico_2027-01-01.pdf');
  assert.strictEqual(E.actFilesNombre_('Barracuda', job, { idx: 1 }, 'jpg'), 'Barracuda_Permiso_náutico_2027-01-01_2.jpg');
  assert.strictEqual(E.actFilesExt_({ file_extension: '.PDF' }), 'pdf'); assert.strictEqual(E.actFilesExt_({ name: 'x.jpeg' }), 'jpeg'); assert.strictEqual(E.actFilesExt_({}), 'jpg');
});
test('actFilesResultado_: first file in order goes to Archivo only when empty; the rest in driveUrls', () => {
  const job = { hasArchivo: false, archMonday: { files: [{ assetId: 1 }, { assetId: 2 }] } };
  let r = E.actFilesResultado_(job, { 2: 'u2' }); assert.strictEqual(r.archivo, 'u2');
  r = E.actFilesResultado_(job, { 1: 'u1', 2: 'u2' }); assert.strictEqual(r.archivo, 'u1'); assert.deepStrictEqual(JSON.parse(r.json).driveUrls, { 1: 'u1', 2: 'u2' });
  assert.strictEqual(E.actFilesResultado_(Object.assign({}, job, { hasArchivo: true }), { 1: 'u1' }).archivo, '', 'never overwrites an existing Archivo');
});
test('actMondayAssets_: GraphQL body, header Authorization, errors thrown', () => {
  let seen;
  const ok = (u, o) => { seen = { u, o }; return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: { assets: [{ id: '11', name: 'a.pdf', public_url: 'https://x/a', file_extension: '.pdf' }] } }) }; };
  const r = E.actMondayAssets_('TOK', [11, 12], ok);
  assert.strictEqual(seen.u, 'https://api.monday.com/v2'); assert.strictEqual(seen.o.headers.Authorization, 'TOK');
  assert.ok(/assets\(ids: \[11,12\]\) \{ id name public_url file_extension \}/.test(JSON.parse(seen.o.payload).query)); assert.strictEqual(r['11'].public_url, 'https://x/a');
  assert.throws(() => E.actMondayAssets_('T', [1], () => ({ getResponseCode: () => 401, getContentText: () => 'no' })), /HTTP 401/);
  assert.throws(() => E.actMondayAssets_('T', [1], () => ({ getResponseCode: () => 200, getContentText: () => '{"errors":[{"message":"bad"}]}' })), /bad/);
});

// end to end on an in-memory spreadsheet with the real seed rows
const { loadGs, fakeSpreadsheet, fakeEnv } = require('./lib');
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), p2 = n => String(n).padStart(2, '0'), files = [];
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: {}, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, mt, name) => ({ b, mt, name }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1) : []; };
  G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true });
  return { ss, G, fe, rows, files };
}
test('seed numbers: 47 document rows with Monday files, 50 files, 3 documents with several files, all Archivo empty', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const vs = E.actVersFromRows_(e.rows('Documentos activos')); const p = J(E.actFilesPlan_(vs, {}));
  assert.strictEqual(p.jobs.length, 47); assert.strictEqual(p.jobs.reduce((n, j) => n + j.files.length, 0), 50); assert.strictEqual(p.jobs.filter(j => j.files.length > 1).length, 3);
  assert.ok(vs.every(v => v.url === ''));
});
function io(e, over) {
  const mondayCalls = [], downloads = [], folderFiles = [];
  const fetch = (u, o) => {
    if (/api\.monday\.com/.test(u)) {
      mondayCalls.push(JSON.parse(o.payload).query);
      const ids = /ids: \[([^\]]*)\]/.exec(JSON.parse(o.payload).query)[1].split(',');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ data: { assets: ids.filter(i => !(over.noUrl || []).includes(i)).map(i => ({ id: i, name: 'f' + i + '.pdf', public_url: 'https://files/' + i, file_extension: '.pdf' })) } }) };
    }
    downloads.push(u); const id = u.split('/').pop();
    if ((over.badDl || []).includes(id)) return { getResponseCode: () => 403, getBlob: () => null };
    return { getResponseCode: () => 200, getBlob: () => ({ name: '', setName(n) { this.name = n; return this; } }) };
  };
  return Object.assign({ token: 'TOK', fetch, folder: () => ({ createFile: b => { folderFiles.push(b.name); return { getUrl: () => 'https://drive.example/' + b.name }; } }), now: () => (over.clock ? over.clock() : Date.now()) }, over.io || {}, { _m: mondayCalls, _d: downloads, _f: folderFiles });
}
test('import: files saved to Drive with the upload naming, same row gets Archivo (first file) + driveUrls, nothing else touched, DATA_VER bumped, guard set when done', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const before = J(e.rows('Documentos activos')); const x = io(e, {});
  const r = J(e.G.ex.actImportarArchivos_(e.ss, x));
  assert.deepStrictEqual([r.ok, r.hechos, r.errores, r.pendientes, r.exhaustos], [true, 50, 0, 0, 0]);
  assert.strictEqual(x._f.length, 50); assert.strictEqual(x._m.length, 2, '50 ids in batches of 25');
  const after = J(e.rows('Documentos activos'));
  after.forEach((row, i) => { const b = before[i]; row.forEach((v, c) => { if (c !== 5 && c !== 13) assert.strictEqual(v, b[c], 'row ' + i + ' col ' + c + ' unchanged'); }); });
  const withFiles = after.filter(r => r[13]); assert.strictEqual(withFiles.length, 47); assert.ok(withFiles.every(r => /^https:\/\/drive\.example\//.test(r[5])));
  const multi = withFiles.map(r => JSON.parse(r[13])).filter(j => j.files.length > 1); assert.strictEqual(multi.length, 3);
  multi.forEach(j => { assert.strictEqual(Object.keys(j.driveUrls).length, j.files.length); });
  assert.ok(x._f.some(n => /^Huracán_Certificado_nacional_de_seguridad_2026-10-06\.pdf$/.test(n)), x._f.slice(0, 3).join());
  assert.ok(x._f.some(n => /_2\.pdf$/.test(n)));
  assert.ok(e.fe.props.DATA_VER);
  // second run: nothing pending
  const r2 = J(e.G.ex.actImportarArchivos_(e.ss, io(e, {}))); assert.deepStrictEqual([r2.hechos, r2.pendientes], [0, 0]);
  // migration sets the guard
  assert.ok(!e.fe.props.MIG_R76_FILES, 'guard only set by the migration when nothing is pending');
});
test('import: errors per file are logged and retried, max 3 tries per asset, other files keep going, never overwrites an existing Archivo', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const first = J(E.actFilesPlan_(E.actVersFromRows_(e.rows('Documentos activos')), {})).jobs[0], bad = String(first.files[0].assetId);
  let r;
  for (let k = 1; k <= 3; k++) { r = J(e.G.ex.actImportarArchivos_(e.ss, io(e, { badDl: [bad] }))); assert.strictEqual(r.errores, 1); }
  assert.strictEqual(JSON.parse(e.fe.props.MIG_R76_TRIES)[bad], 3);
  r = J(e.G.ex.actImportarArchivos_(e.ss, io(e, { badDl: [bad] }))); assert.deepStrictEqual([r.hechos, r.errores, r.exhaustos], [0, 0, 1], 'given up after 3');
  assert.ok(e.rows('Errores').length >= 3);
  // existing Archivo is never replaced
  const e2 = env(); e2.G.ex.migrateActivosSeed20261211_(e2.ss);
  const d = e2.ss.getSheetByName('Documentos activos'), ix = d._d.rows.findIndex(row => row[13]); d._d.rows[ix][5] = 'https://mine';
  e2.G.ex.actImportarArchivos_(e2.ss, io(e2, {}));
  assert.strictEqual(d._d.rows[ix][5], 'https://mine');
});
test('import: time box (60 s) stops between files and resumes next run', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  let t = 0; const x = io(e, { clock: () => t }), f0 = x.fetch; x.fetch = (u, o) => { if (!/api\.monday/.test(u)) t += 7000; return f0(u, o); };
  const r = J(e.G.ex.actImportarArchivos_(e.ss, x));
  assert.ok(r.hechos > 0 && r.hechos < 50 && r.pendientes === 50 - r.hechos, JSON.stringify(r));
  const r2 = J(e.G.ex.actImportarArchivos_(e.ss, io(e, {}))); assert.strictEqual(r2.pendientes, 0); assert.strictEqual(r.hechos + r2.hechos, 50);
});
test('import: no MONDAY_TOKEN = nothing happens, ONE Errores row ever, guard NOT set; migration waits for the seed; admin API refuses op', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const n0 = e.rows('Errores').length;
  for (let k = 0; k < 3; k++) { const r = J(e.G.ex.migrateActivosArchivos20261211_(e.ss)); assert.ok(r.sinToken); }
  assert.strictEqual(e.rows('Errores').length, n0 + 1); assert.ok(!e.fe.props.MIG_R76_FILES);
  const e2 = env(); assert.ok(J(e2.G.ex.migrateActivosArchivos20261211_(e2.ss)).esperando);
  e.ss.getSheetByName('Usuarios')._d.rows.push(['Jesús', '3333', 'op', 'sí']);
  assert.throws(() => e.G.ex.importarArchivosMonday('3333'), /admin/);
});
test('import: a document with no files / annulled rows do not break; assets missing in the Monday answer count a try', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const first = J(E.actFilesPlan_(E.actVersFromRows_(e.rows('Documentos activos')), {})).jobs[0], miss = String(first.files[0].assetId);
  const r = J(e.G.ex.actImportarArchivos_(e.ss, io(e, { noUrl: [miss] })));
  assert.strictEqual(r.errores, 1); assert.strictEqual(r.hechos, 49); assert.strictEqual(r.pendientes, 1);
});
