// Round 48: bitácora table counts everything that went out as used while the Regreso is missing (same as the server cost).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
test('bitRowsHtml: no regreso → used = salida (pend), note shown', () => {
  assert.ok(html.indexOf("const used=!hasO?null:bev?(hasB?Math.max(0,o-bk):o):o;") >= 0);
  assert.ok(html.indexOf('Sin regreso todavía: se cuenta como consumido todo lo que salió.') >= 0);
});
