// Round 110: Actualizar refreshes only that departure; crews are read all at once.
const assert = require('assert');
const fs = require('fs');
const { loadNew, fakeSpreadsheet, fakeEnv, test } = require('./lib');
const mb = (pk, item, av) => ({ pk: pk, availability: { uri: '/api/v1/companies/thegaiaexperience/items/' + item + '/availabilities/' + av + '/', headline: '' }, customers: [], resource_uses: [] });
const MAN = { bookings: [mb(1, 274513, -50044994), mb(2, 274513, -50044994), mb(3, 244134, 2007559946)] };
function run(soloAv) {
  const ss = fakeSpreadsheet(), env = fakeEnv(ss), L = loadNew(env), calls = [], batches = [];
  const io = { nowMs: Date.UTC(2026, 11, 20, 18, 0),
    call: p => { calls.push(p); if (/manifest/.test(p)) return MAN; throw new Error('single crew read not expected'); },
    callMany: ps => { batches.push(ps); return ps.map(() => ({ crew_members: [] })); } };
  const r = L.get('fhRefrescarFecha_')(ss, '2026-12-20', io, soloAv);
  return { r, calls, batches };
}
test('round110: Actualizar with an availability reads the manifest once and only that departure (one crew read)', () => {
  const x = run('-50044994');
  assert.strictEqual(x.calls.length, 1);
  assert.strictEqual(x.r.reservas, 2);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(x.batches)), [['items/274513/availabilities/-50044994/crew-members/']]);
});
test('round110: the scheduled read (no availability) does the whole day and reads every crew in ONE batch', () => {
  const x = run('');
  assert.strictEqual(x.r.reservas, 3);
  assert.strictEqual(x.batches.length, 1);
  assert.strictEqual(x.batches[0].length, 2);
});
test('round110: wiring — fetchAll, API takes the availability, app sends it, version bumped', () => {
  const src = fs.readFileSync(__dirname + '/../apps-script/fhread.gs', 'utf8'), html = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');
  assert.ok(/UrlFetchApp\.fetchAll\(/.test(src) && /function fhActualizar\(pin, fecha, av\)/.test(src));
  assert.ok(/data-fhav="\$\{esc\(d\.id\)\}"/.test(html) && /srv\('fhActualizar',fecha,av\|\|''\)/.test(html) && /fhUpd\(fhu\.dataset\.fhupd,fhu\.dataset\.fhav\)/.test(html));
  assert.ok(/const APP_VER='v(10[2-9]|1[1-9]\d)'/.test(html) && /al-ops-v(10[2-9]|1[1-9]\d)/.test(fs.readFileSync(__dirname + '/../docs/sw.js', 'utf8')));
});
