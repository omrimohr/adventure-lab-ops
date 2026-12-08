// Round 66: the app opens with the NEWEST saved data (not the snapshot of the last app start); refreshes of the default window update the start cache.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
test('start uses cacheNewest; refreshes reuse the default window key', () => {
  assert.ok(/const c=cacheNewest\(pin\);/.test(html), 'start reads the newest cache');
  assert.ok(/function cacheNewest\(pin\)\{[\s\S]*?c\.at>best\.at[\s\S]*?return best;/.test(html));
  assert.ok(/S\.winDef=!from&&!to;/.test(html));
  assert.ok(/const winArgs=\(\)=>S\.winDef\?\['',''\]:\[S\.win\.from,S\.win\.to\]/.test(html));
  assert.ok(!/load\(S\.win\.from,S\.win\.to\)/.test(html), 'no refresh path saves only under the dated key');
  assert.ok(/async function refresh\(quiet\)\{[\s\S]*?load\(\.\.\.winArgs\(\)\)/.test(html));
});
