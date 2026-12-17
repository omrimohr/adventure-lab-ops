// Round 76: Activos owner feedback — quiet document line in departures, no "Monday" in the UI, in-app file viewer, collapsed old versions,
// status wording, no manual status, persistent warnings.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), act = read('apps-script/activos.gs'), app = read('apps-script/app.gs');
const E = loadNew().ex;

test('round 76: APP_VER = CACHE suffix', () => {
  assert.strictEqual(/const APP_VER='(v\d+)'/.exec(html)[1], /const CACHE = 'al-ops-(v\d+)'/.exec(sw)[1]);
});
test('round 76: Activos screens never mention Monday (the data column stays internal)', () => {
  const ui = html.slice(html.indexOf('activos(){'), html.indexOf('sreport(){')) + html.slice(html.indexOf('// ===== Activos (ronda 75)'), html.indexOf('// ===== Estimados (solo admin'));
  assert.ok(!/Monday/i.test(ui), 'no Monday in the Activos UI');
  const p = E.actPerfil_({ id: 'A', nombre: 'X', tipo: 'ponton', activo: true, estado: '' }, E.actDocsPorActivo_([
    { id: 'V1', activoId: 'A', documento: 'Permiso náutico', vence: '2027-01-01', noVence: false, url: '', impreso: false, subidoMs: 1, subido: '2026-01-01', por: 'Monday', anulado: false, motivo: '', mondayId: '1', cid: '', archMonday: { files: [{ name: 'a.pdf' }] }, desde: '0000-00-00', ix: 0 }])['A'], [], '2026-12-11');
  assert.ok(p.docs[0].importado && p.docs[0].por === '' && p.docs[0].versiones[0].por === '' && !JSON.stringify(p).includes('Monday'));
  assert.ok(!/Importado|Impreso en el barco|Subido /.test(ui), 'no Importado / Impreso / Subido in the UI (round 76c)');
});
test('round 76: no manual status anywhere (UI, API, availability, KPI)', () => {
  assert.ok(!/setEstadoActivo|openActEstado|data-actest|Estado manual|Historial de estado/.test(html + app));
  assert.ok(!/function setEstadoActivo/.test(act));
  const p = E.actPerfil_({ id: 'A', nombre: 'X', tipo: 'ponton', activo: true, estado: 'En taller' }, [], [], '2026-12-11');
  assert.ok(p.status.disp && p.estado === undefined && p.log === undefined && p.kpi.taller === undefined);
  assert.ok(!/Ya no es nuestro/.test(html) && /data-actdel/.test(html), 'round 84: retire = owner-only "Eliminar activo" button (the edit-sheet switch is gone)');
});
test('round 76: documents open INSIDE the app (getArchivoActivo → Blob, preview + download)', () => {
  assert.ok(/async function actVer\(vid,descargar\)/.test(html) && /srv\('getArchivoActivo',vid\)/.test(html) && /new Blob\(\[u8\],\{type:r\.mime\}\)/.test(html) && /createObjectURL/.test(html) && /l\.download=/.test(html));
  assert.ok(!/href="\$\{esc\(dc\.url\)\}"|href="\$\{esc\(v\.url\)\}"/.test(html), 'no direct Drive links');
  assert.ok(/data-actver=/.test(html) && /data-actdl=/.test(html));
});
test('round 76: document sheet = current version first, "Versiones anteriores (N)" collapsed, each with its own Ver / Descargar', () => {
  const b = html.slice(html.indexOf('function openActDoc'), html.indexOf('async function actVer'));
  assert.ok(/Versiones anteriores \(\$\{prev\.length\}\)/.test(b) && /id="actPrev" hidden/.test(b) && /aria-expanded="false"/.test(b));
  assert.ok(b.indexOf('versión actual') < b.indexOf('Versiones anteriores') && /prev\.map\(vrow\)/.test(b) && /files\(v\)/.test(b));
  assert.ok(/data-actprev/.test(html) && /actPrev/.test(html));
});
test('round 76: quiet departure line, never an alert', () => {
  assert.ok(!/actNdAlerts/.test(html) && / vencido \('/.test(html));
  assert.ok(/class="crewhint actwarn"/.test(html));
});
test('round 76: persistent notification stages for 40 consecutive days', () => {
  const a = { id: 'A', nombre: 'Huracán', tipo: 'velero', activo: true }, g = { documento: 'Certificado nacional de seguridad', actual: { vence: '2027-02-10' } };
  const day = n => new Date(Date.parse('2027-02-10T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  const stages = [];
  for (let n = 45; n >= -10; n--) { const t = E.actAvisoTexto_(a, g, day(n)); if (n > 30) assert.strictEqual(t, null); else assert.ok(t, n + ''); if (t) stages.push(t.replace(/\d+ días?\)?$/, 'N')); }
  assert.ok(/menos de 30 días \(10 feb\)/.test(E.actAvisoTexto_(a, g, day(30))) && /menos de 15 días \(10 feb\)/.test(E.actAvisoTexto_(a, g, day(14))) && /vence en 7 días/.test(E.actAvisoTexto_(a, g, day(7))) && /vence hoy/.test(E.actAvisoTexto_(a, g, day(0))) && /vencido desde 10 feb \(3 días\)/.test(E.actAvisoTexto_(a, g, day(-3))));
  // renewed (new version with a later date) → warnings stop
  const docs = E.actDocsPorActivo_([{ id: 'v1', activoId: 'A', documento: g.documento, vence: '2027-02-10', noVence: false, url: '', subidoMs: 1, por: 'u', anulado: false, desde: '2026-01-01', ix: 0 }, { id: 'v2', activoId: 'A', documento: g.documento, vence: '2028-02-10', noVence: false, url: '', subidoMs: 2, por: 'u', anulado: false, desde: '2027-02-01', ix: 1 }]);
  assert.strictEqual(J(E.actAvisos_([a], docs, '2027-02-05')).length, 0, 'renewal ends the warnings');
  assert.ok(/getArchivoActivo: 1/.test(app));
});
