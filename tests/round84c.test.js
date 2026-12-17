// Round 84c (17 Dec 2026): La Ramona por tramos (min 2000 covers ramona_pax_base pax, + persona per extra pax, capped at max).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const code = read('apps-script/Code.gs'), html = read('docs/index.html'), sw = read('docs/sw.js');
const E = loadNew().ex;

test('ramonaRenta_ tiers: ≤6 pax 2,000 · 7 → 2,300 · 8+ → 2,500; 0 pax = 0; invalid = 0', () => {
  const t = { 0: 0, 1: 2000, 5: 2000, 6: 2000, 7: 2300, 8: 2500, 9: 2500, 30: 2500 };
  Object.keys(t).forEach(p => assert.strictEqual(E.ramonaRenta_(Number(p), {}), t[p], p + ' pax'));
  assert.strictEqual(E.ramonaRenta_('x', {}), 0);
});
test('ramonaRenta_ honours ramona_pax_base / persona / min / max from Config', () => {
  assert.strictEqual(E.ramonaRenta_(4, { ramona_pax_base: '4' }), 2000);
  assert.strictEqual(E.ramonaRenta_(5, { ramona_pax_base: '4', ramona_persona: '150' }), 2150);
  assert.strictEqual(E.ramonaRenta_(3, { ramona_pax_base: '0', ramona_min: '1000', ramona_persona: '200' }), 1600);
  assert.strictEqual(E.ramonaRenta_(10, { ramona_max: '2200' }), 2200);
});
test('config ramona_pax_base: default 6, whole number 0–100, label', () => {
  assert.strictEqual(E.configFromRows_([]).ramona_pax_base, '6');
  assert.strictEqual(E.configFromRows_([]).ramona_min, '2000');
  assert.deepStrictEqual(J(E.validateConfig_('ramona_pax_base', '8')), { key: 'ramona_pax_base', value: '8' });
  assert.deepStrictEqual(J(E.validateConfig_('ramona_pax_base', '0')), { key: 'ramona_pax_base', value: '0' });
  assert.deepStrictEqual(J(E.validateConfig_('ramona_pax_base', '100')), { key: 'ramona_pax_base', value: '100' });
  ['101', '-1', '2.5', 'abc', '', '6,5'].forEach(v => assert.throws(() => E.validateConfig_('ramona_pax_base', v), /inválido/, v));
  assert.ok(/ramona_pax_base: 'La Ramona: pax incluidos en el mínimo'/.test(read('apps-script/app.gs')));
});
function env(stored) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  if (stored !== undefined) { const sh = ss.insertSheet('Config'); sh.appendRow(['Clave', 'Valor', 'Actualizado', 'Por']); sh.appendRow(['ramona_min', stored, new Date(), 'Omri']); }
  const rows = n => { const sh = ss.getSheetByName(n); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, E: G.ex, rows };
}
test('migrateRamonaTramos20261217_: stored 1200 → 2000 once, logged in Cambios config, REBUILD_PENDING; second run skipped', () => {
  const e = env('1200');
  const r = J(e.E.migrateRamonaTramos20261217_(e.ss));
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(e.rows('Config').map(x => [x[0], String(x[1])]), [['ramona_min', '2000']]);
  const log = e.rows('Cambios config'); assert.strictEqual(log.length, 1);
  assert.strictEqual(log[0][1], 'Round 63 (Omri)'); assert.ok(log[0].map(String).includes('ramona_min'));
  assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R84C_RAM, '1');
  assert.deepStrictEqual(J(e.E.migrateRamonaTramos20261217_(e.ss)), { skipped: true });
  assert.strictEqual(e.rows('Cambios config').length, 1);
});
test('migrateRamonaTramos20261217_: already 2000 (or default) → nothing changed, no log, guard set', () => {
  const e = env('2000');
  assert.strictEqual(J(e.E.migrateRamonaTramos20261217_(e.ss)).changed, false);
  assert.strictEqual(e.rows('Cambios config').length, 0); assert.strictEqual(e.fe.props.MIG_R84C_RAM, '1'); assert.notStrictEqual(e.fe.props.REBUILD_PENDING, '1');
  const e2 = env();
  assert.strictEqual(J(e2.E.migrateRamonaTramos20261217_(e2.ss)).changed, false); assert.strictEqual(e2.rows('Cambios config').length, 0);
});
test('wiring: migration called from rebuildPrep_; APP_VER = CACHE = v75', () => {
  assert.ok(/prep migrateRamonaTramos20261217_'\); try \{ if \(!prepAgotado_\(\)\) migrateRamonaTramos20261217_\(ss\)/.test(code));
  assert.ok(/APP_VER\s*=\s*'v75'/.test(html)); assert.ok(/al-ops-v75/.test(sw));
});
