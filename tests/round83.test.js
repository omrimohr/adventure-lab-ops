// Round 83: Eventuales › Barcos externos rows open the departure; ‹ returns to Eventuales
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./lib');
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
test('round83 externos rows are buttons with data-extdep', () => {
  assert.ok(/data-extdep="\$\{esc\(x\.pk\)\}"/.test(html));
  assert.ok(/on\('\[data-extdep\]'\);if\(exd\)\{S\.depFrom='evx'/.test(html));
});
test('round83 depBack evx → Eventuales', () => {
  const m = html.match(/const depBack=from=>\{[^\n]*\};/);
  const depBack = eval('(' + m[0].replace(/^const depBack=/, '').replace(/;$/, '') + ')');
  assert.deepStrictEqual(depBack('evx'), { back: 'Eventuales', backTo: 'ev' });
  assert.deepStrictEqual(depBack('ev|Juan'), { back: 'Juan', backTo: 'ev', backView: 'person', backArg: 'Juan' });
});

