// Round 33: Operación check-in split into Tours / Rentas, sheet "Sin check-in"
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { J, test } = require('./lib');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8');
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({ciSplit,daySummary,rentaEndKey})', { document: {}, window: {} });

test('APP_VER = CACHE = v29+', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 29);
});
const D = '2026-11-20';
const dep = (o, bks) => Object.assign({ id: 'x', date: D, time: '09:00', end: D + ' 12:00', tipo: 'compartido', barco: 'sup', item: 'Tour', bookings: bks }, o);
const bk = (pk, n, i, ns) => ({ pk: pk, pax: n, ci: { in: i, n: n, ns: ns || 0 } });
const ren = (o, bks) => dep(Object.assign({ tipo: 'renta', time: '10:00', end: D + ' 12:00' }, o), bks);

test('ciSplit: tours as dayCi, rentals missing only after the end', () => {
  const ds = [dep({}, [bk(1, 10, 10)]), dep({ time: '11:00', end: D + ' 14:00' }, [bk(2, 12, 12)]), ren({}, [bk(3, 2, 2), bk(4, 2, 0)]), ren({ time: '15:00', end: D + ' 17:00' }, [bk(5, 4, 0)])];
  let s = J(U.ciSplit(ds, D + ' 13:00'));   // 1st rental ended (12:00), 2nd not yet
  assert.deepStrictEqual([s.t.in, s.t.n, s.t.st], [22, 22, 'ok']);
  assert.deepStrictEqual([s.r.in, s.r.n, s.r.st, s.r.miss.length, s.r.miss[0].b.pk], [6, 8, 'warn', 1, 4]);
  s = J(U.ciSplit(ds, D + ' 11:00'));       // no rental ended: looks complete
  assert.deepStrictEqual([s.r.in, s.r.n, s.r.st, s.r.miss.length], [8, 8, 'ok', 0]);
  s = J(U.ciSplit(ds, '2026-11-21 08:00'));  // past day: everything ended
  assert.deepStrictEqual([s.r.in, s.r.n], [2, 8]);
});
test('ciSplit: tours missing are warn only once started; Fin <= Inicio → Inicio + 2 h; passes/cancelled/empty parts excluded', () => {
  const t = dep({ time: '15:00', end: D + ' 18:00' }, [bk(1, 5, 3)]);
  assert.strictEqual(U.ciSplit([t], D + ' 10:00').t.st, 'mute');
  assert.strictEqual(U.ciSplit([t], D + ' 15:30').t.st, 'warn');
  assert.strictEqual(U.ciSplit([t], D + ' 15:30').t.miss[0].p, 2);
  assert.strictEqual(U.rentaEndKey(ren({ end: D + ' 10:00' }, [])), D + ' 12:00');
  const r = ren({ end: '' }, [bk(9, 2, 0)]);
  assert.strictEqual(U.ciSplit([r], D + ' 11:59').r.miss.length, 0);
  assert.strictEqual(U.ciSplit([r], D + ' 12:00').r.miss.length, 1);
  const x = J(U.ciSplit([dep({ barco: 'otro' }, [bk(1, 3, 0)]), dep({ cn: { all: true }, bookings: [] }, [])], D + ' 20:00'));
  assert.deepStrictEqual(x, { t: null, r: null });
  const only = J(U.ciSplit([ren({}, [bk(1, 2, 2)])], D + ' 20:00'));
  assert.strictEqual(only.t, null); assert.strictEqual(only.r.st, 'ok');
  assert.strictEqual(U.ciSplit([dep({}, [{ pk: 1 }])], D + ' 20:00').t, null);   // bookings without check-in data
});
test('daySummary carries cs; old ci kept', () => {
  const s = U.daySummary([dep({ ci: { in: 1, n: 2, ns: 0 } }, [bk(1, 2, 1)])], D + ' 10:00', D, D);
  assert.strictEqual(s.cs.t.n, 2); assert.ok(s.ci);
});
test('wiring: split line, sheet, row opens departure', () => {
  assert.ok(/data-cisheet="\$\{k\}"/.test(html) && />Check-in \$\{o\.in\}\/\$\{o\.n\}/.test(html));
  assert.ok(/sheet\('Sin check-in'/.test(html) && /Todos con check-in/.test(html));
  assert.ok(/#\$\{esc\(m\.b\.pk\)\} · \$\{esc\(m\.d\.time\)\} \$\{esc\(m\.d\.item\)\}/.test(html));
  assert.ok(/const cid=on\('\[data-cidep\]'\);if\(cid\)\{const id=cid\.dataset\.cidep;closeSheet\(\);S\.depFrom='';stackView=\{name:'dep'/.test(html));
  assert.ok(!/bdot \$\{BD\[tst\]/.test(html) && /\$\{cp\('t',cs\.t,'Tours'\)\}/.test(html) && /\$\{cp\('r',cs\.r,'Rentas'\)\}/.test(html));   // check-in lives under each count, no separate row/dot
  assert.ok(/<div class="r f">\$\{revB\}\$\{warnB\}/.test(html));
});
