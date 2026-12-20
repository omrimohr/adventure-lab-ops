// Round 107: FareHarbor dashboard readings (FH lector) → overlay in webhook shape, by pk.
const assert = require('assert');
const fs = require('fs');
const { loadNew, test } = require('./lib');
const E = () => loadNew().ex;
// real manifest shape (19 Dec 2026, booking 393556438 Sunrise Paddleboard Tour, trimmed)
const MB = { pk: 393556438, availability: { uri: '/api/v1/companies/thegaiaexperience/items/244134/availabilities/2007559946/', start_at: '2026-12-19T06:10:00', headline: 'Amanecer' },
  customers: [{ pk: 1150478773, checkin_status: { uri: '/api/v1/companies/thegaiaexperience/checkin-statuses/97161/', pk: 97161 } }, { pk: 1150478774, checkin_status: null }, { pk: 1150478775, checkin_status: { pk: 97162 } }],
  resource_uses: [{ resource_uri: '/api/v1/companies/thegaiaexperience/resources/97667/', resource_pk: null, use_count: 6, resource_use_pk: 1 }, { resource_uri: '/api/v1/companies/thegaiaexperience/resources/97667/', resource_pk: null, use_count: -6, resource_use_pk: 2 }, { resource_uri: '/api/v1/companies/thegaiaexperience/resources/308531/', resource_pk: null, use_count: 2, resource_use_pk: 3 }] };
test('round107: fhConv_ maps the manifest to webhook shape by pk', () => {
  const o = E().fhConv_(MB);
  assert.strictEqual(o.pk, '393556438'); assert.strictEqual(o.av, '2007559946'); assert.strictEqual(o.fecha, '2026-12-19'); assert.strictEqual(o.hl, 'Amanecer');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(o.cust["1150478773"])), { pk: 97161, type: 'checked-in', name: 'checked in' });
  assert.strictEqual(o.cust['1150478774'], null);
  assert.strictEqual(o.cust['1150478775'].type, 'no-show');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(o.res.map(r => [r.resource.pk, r.use_count]))), [[97667, 6], [97667, -6], [308531, 2]]);
  assert.strictEqual(E().fhConv_({ pk: 1, availability: {}, customers: [] }).res, null);
});
test('round107: fhApply_ only when the reading is newer; check-in via checkinOf_; resources keep payload names', () => {
  const X = E(), o = X.fhConv_(MB);
  const mk = () => ({ pk: 393556438, availability: { headline: '' }, customers: [{ pk: 1150478773, checkin_status: null }, { pk: 1150478774, checkin_status: null }, { pk: 999, checkin_status: null }], resource_uses: [{ pk: 9, resource: { pk: 97667, name: 'Tablas de SUP [Yak]' }, use_count: 4 }] });
  const old = X.fhApply_(mk(), o, 1000, 2000);
  assert.strictEqual(old.customers[0].checkin_status, null, 'older reading ignored');
  const b = X.fhApply_(mk(), o, 3000, 2000);
  assert.strictEqual(X.checkinOf_(b.customers[0]), 'in');
  assert.strictEqual(X.checkinOf_(b.customers[1]), 'pending');
  assert.strictEqual(b.customers[2].checkin_status, null, 'customer not in the reading untouched');
  assert.strictEqual(b.availability.headline, 'Amanecer');
  assert.strictEqual(b.resource_uses[0].resource.name, 'Tablas de SUP [Yak]');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(X.resourcesFrom_([b]).map(r => [String(r.pk), r.n]))), [['97667', 0], ['308531', 2]]);
});
test('round107: scheduled read hours 07/10/13/16/19/22 Cancún, once per slot', () => {
  const X = E(), at = h => Date.parse('2026-12-20T' + h + ':05:00-05:00');
  assert.ok(X.fhToca_(at('07'), '')); assert.ok(X.fhToca_(at('22'), ''));
  assert.ok(!X.fhToca_(at('08'), '')); assert.ok(!X.fhToca_(at('23'), ''));
  assert.ok(!X.fhToca_(at('10'), new Date(at('10') - 10 * 60000).toISOString()));
});
test('round107: wiring (router, getData flag, overlay in latestFromRaw_ / recomputeSalidas_, client button)', () => {
  const code = fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8'), app = fs.readFileSync(__dirname + '/../apps-script/app.gs', 'utf8'), html = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');
  assert.ok(/fhOverlayLatest_\(ss, latest\)/.test(code)); assert.ok(/fhApply_\(b, ov\.ov/.test(code)); assert.ok(/migrateFhLectorTrigger_\(ss\)/.test(code));
  assert.ok(/fhActualizar: typeof fhActualizar/.test(app)); assert.ok(/fhRead: !!\(sist\.FH_READER_URL/.test(app));
  assert.ok(/data-fhupd/.test(html)); assert.ok(/srv\('fhActualizar'/.test(html));
});
