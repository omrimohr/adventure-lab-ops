// Round 45: Personas (future day summary) excludes day passes; they are shown apart ("· day pass N").
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
test('Personas excludes day passes and shows them apart', () => {
  assert.ok(/<div class="k">Personas<\/div><div class="bigv">\$\{dact\.filter\(d=>!isPase\(d\)\)/.test(html));
  assert.ok(html.indexOf("' · day pass '+dp") >= 0);
});
