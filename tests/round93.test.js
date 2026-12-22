'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
test('version check fetches sw.js past every cache and compares with APP_VER', () => {
  assert.ok(/fetch\('sw\.js\?t='\+Date\.now\(\),\{cache:'no-store'\}\)/.test(html));
  assert.ok(/m\[1\]===window\.APP_VER/.test(html) && /sessionStorage/.test(html) && /unregister/.test(html));
  assert.ok(/updateViaCache:'none'/.test(html));
});
test('sw install busts the CDN, activate keeps the sellers cache, fetch skips vendedores and sw.js', () => {
  assert.ok(/'v=' \+ CACHE/.test(sw) && /c\.put\(new Request\(u\), r\)/.test(sw));
  assert.ok(/\/\^al-ops-v\\d\+\$\/\.test\(k\) && k !== CACHE/.test(sw)); // round 95: only shell caches (al-ops-v<N>); al-ops-docs and al-vend-* survive
  assert.ok(/vendedores/.test(sw) && /sw\\\\\.js/.test(sw) || /sw\\\.js/.test(sw));
});
