// Round 60: Afiliados tab seeded from the FareHarbor list of 6 Dec 2026; the 10 referral affiliates are set
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
const E = loadNew().ex;
test('AFIL_FH_20261206: 115 affiliates, 10 referral (FareHarbor 6 Dec)', () => {
  const l = J(E.AFIL_FH_20261206); assert.strictEqual(l.length, 115);
  assert.deepStrictEqual(l.filter(a => a[1] === 'referral').map(a => a[0]).sort(), ['Anahi Alianza', 'Angie Vilchis', 'Azul Bacalar Property', 'Bacalar Top Experiences', 'Bacalar’s Xperience', 'Bakance', 'BoatBooker', 'FareHarbor Distribution Network - MXN', 'Guias Intrepid', 'Makaabá Eco-Boutique']);
});
test('planAfiliadosFH_: default billing rows of referral affiliates change; billing / existing referral untouched; missing appended', () => {
  const k = E.afilKey_;
  const rows = [[k('Anahi Alianza'), 'Anahi Alianza', 'billing', '', ''], [k('Che Bacalar'), 'Che Bacalar', 'billing', '', ''], [k('Bakance'), 'Bakance', 'referral', '', 'manual']];
  const p = J(E.planAfiliadosFH_(rows, [['Anahi Alianza', 'referral', '429332', 'Referral - 20% + IVA'], ['Che Bacalar', 'billing', '1', 'x'], ['Bakance', 'referral', '285979', 'y'], ['BoatBooker', 'referral', '432551', 'z']]));
  assert.deepStrictEqual(p.set.map(x => [x.row, x.tipo]), [[2, 'referral']]);
  assert.deepStrictEqual(p.add.map(r => [r[1], r[2]]), [['BoatBooker', 'referral']]);
  assert.ok(/migrateAfiliadosFH20261206_\(ss\)/.test(code.slice(code.indexOf('function rebuildPrep_'))), 'run from rebuildPrep_');
  assert.ok(/setRebuildPending_\(\); bumpMapVer_\(\)/.test(code.slice(code.indexOf('function migrateAfiliadosFH20261206_'))));
});
