// Round 150: guests' review page and sellers' app point to ops.adventurelab.mx
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test, loadGs, fakeSpreadsheet, fakeEnv } = require('./lib');
const R = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8'), NEW = 'https://ops.adventurelab.mx/vendedores/', OLD = 'https://omrimohr.github.io/adventure-lab-ops/vendedores/';
test('round150: no page uses the old address', () => {
  ['docs/index.html', 'docs/opinion/index.html', 'docs/vendedores/index.html', 'docs/vendedores/admin.html'].forEach(f => assert.ok(!/omrimohr\.github\.io/.test(R(f)), f));
  assert.ok(R('docs/index.html').includes("const RVW_URL='https://ops.adventurelab.mx/opinion/'"));
});
function run(url) {
  const ss = fakeSpreadsheet({}), G = loadGs(['Code.gs', 'app.gs', 'vendedores.gs'].map(f => R('apps-script/' + f)), fakeEnv(ss)), C = G.ctx; C.vdEnsureNow_(ss);
  const sh = ss.getSheetByName('Vend · Config'), i = sh._d.rows.findIndex(r => r[0] === 'app_url'); sh._d.rows[i][1] = url;
  const before = sh._d.rows.length, others = JSON.stringify(sh._d.rows.filter(r => r[0] !== 'app_url').map(r => r.slice(0, 2)));
  C.vdEnsureNow_(ss);
  assert.strictEqual(sh._d.rows.length, before); assert.strictEqual(JSON.stringify(sh._d.rows.filter(r => r[0] !== 'app_url').map(r => r.slice(0, 2))), others);
  return sh._d.rows.find(r => r[0] === 'app_url')[1];
}
test('round150: the stored old link is replaced once, an address typed by hand stays', () => {
  assert.strictEqual(run(OLD), NEW); assert.strictEqual(run('https://otra.mx/x/'), 'https://otra.mx/x/');
});
