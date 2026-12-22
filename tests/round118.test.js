// Round 118: Eventuales by dates — tap a person to see the detail (lines come in the same report).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const E = loadNew().ex, J = x => JSON.parse(JSON.stringify(x));
const ev = (d, h, item, av, n, rol, tot, o) => { o = o || {}; return ['', d, h, item, av, n, '', rol, '', o.dur || '', '', '', '', o.hx || 0, tot, o.regla || '', '', o.aj || '', o.tr || 0, '']; };
test('round118: report lines per person add up to the total; adjustments and payments listed; only the period', () => {
  const rows = [ev('2026-12-17', '14:30', 'Shared Sailing Tour', -50047700, 'Ana', 'Capitan', 600, { dur: 3, hx: 100 }), ev('2026-12-16', '09:00', 'Bacalar Lagoon Boat Tour', 2010808768, 'Ana', 'Capitan', 450, { tr: 50 }),
    ev('2026-12-16', '09:00', 'Bacalar Lagoon Boat Tour', 2010808768, 'Ana', 'Ajuste', 150, { aj: 'AS1', regla: 'Ajuste: Bono' }), ev('2026-12-18', '09:00', 'X', 1, 'Ana', 'Capitan', 999)];
  const r = J(E.eventualesReport_(rows, [['', 'Ana', 200, '2026-12-17'], ['', 'Ana', 5, '2026-12-20']], '2026-12-16', '2026-12-17')).rows[0];
  assert.strictEqual(r.ganado, 1200); assert.strictEqual(r.lines.reduce((a, l) => a + l.tot, 0), r.ganado);
  assert.deepStrictEqual(r.lines.map(l => [l.d, l.h, l.av, l.aj]), [['2026-12-16', '09:00', '2010808768', ''], ['2026-12-16', '09:00', '2010808768', 'Bono'], ['2026-12-17', '14:30', '-50047700', '']]);
  assert.deepStrictEqual(r.pagos, [{ d: '2026-12-17', m: 200 }]); assert.strictEqual(r.salidas, 2);
});
test('round118: a time-only cell (1899 Date) is shown as HH:mm', () => {
  const l = J(E.eventualesReport_([ev('2026-12-16', '07:05', 'X', 1, 'Ana', 'Guia', 1)], [], '2026-12-16', '2026-12-16')).rows[0].lines[0]; assert.strictEqual(l.h, '07:05');
  assert.ok(/h: hhmmCell_\(r\[2\]\)/.test(fs.readFileSync(path.join(__dirname, '..', 'apps-script/app.gs'), 'utf8')));
});
test('round118: client wiring', () => {
  assert.ok(/if\(S\.evp\)return V\.personRange\(name\)/.test(html));
  assert.ok(/ensureRange\(a\[0\],a\[0\]\)/.test(html), 'a departure outside the loaded window is fetched');
});
