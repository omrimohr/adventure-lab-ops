// Pure UI helpers of docs/index.html (block between PURE-BEGIN / PURE-END), run in node without a DOM.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const names = 'fdate fdt fixDates wkLabel hid hids personasTxt typesLine relAgo advanceClock bitParts money2 cacheKey strHash addD wkStart fmt esc CACHE_MAX fhAvailUrl fhBookUrl fhA depAlertN supFor supRemember isRenta noRes depAlerts needsReview depSection DEP_FILTERS depFilter dayCounts'.split(' ');
const U = vm.runInNewContext(m[1] + '\n({' + names.join(',') + '})', {});

test('UI: dates always "dom. 15/nov 2026" (3-letter weekday + dot, day/month, year)', () => {
  assert.strictEqual(U.fdate('2026-11-15'), 'dom. 15/nov 2026');
  assert.strictEqual(U.fdate('2026-01-05'), 'lun. 5/ene 2026');
  assert.strictEqual(U.fdate('2026-11-18'), 'mié. 18/nov 2026');
  assert.strictEqual(U.fdate('2026-11-19', true), 'jue. 19/nov');
  assert.strictEqual(U.fdt('2026-11-24 10:15'), 'mar. 24/nov 2026 10:15');
  assert.strictEqual(U.fdt(''), '');
  assert.strictEqual(U.fixDates('Falta bitácora: 2026-11-23 14:00 Private Boat Tour'), 'Falta bitácora: lun. 23/nov 2026 14:00 Private Boat Tour');
  assert.strictEqual(U.fixDates('Falta reporte de Comercial del 2026-11-23'), 'Falta reporte de Comercial del lun. 23/nov 2026');
  assert.strictEqual(U.wkLabel('2026-11-19'), 'Semana jue. 19/nov – mié. 25/nov 2026');
  assert.strictEqual(U.wkLabel('2026-12-31'), 'Semana jue. 31/dic – mié. 6/ene 2027');
});

test('UI: "#" appears exactly once', () => {
  assert.strictEqual(U.hid('#123'), '#123');
  assert.strictEqual(U.hid('123'), '#123');
  assert.strictEqual(U.hid('##123'), '#123');
  assert.strictEqual(U.hid(' # 123'), '#123');
  assert.strictEqual(U.hid(''), '');
  assert.strictEqual(U.hid(null), '');
  assert.strictEqual(U.hid('ABC#12'), 'ABC#12', 'a # inside the id is kept, none is added');
  assert.strictEqual(U.hids('#1, 2,##3'), '#1, #2, #3');
  assert.strictEqual(U.hids(''), '');
});

test('UI: customer-type breakdown only with more than one distinct type; never "pax" + "Adult" saying the same thing', () => {
  assert.strictEqual(U.typesLine('2× Adult'), '');
  assert.strictEqual(U.typesLine(''), '');
  assert.strictEqual(U.typesLine('2× Adult, 1× Child'), '2 Adult · 1 Child');
  assert.strictEqual(U.typesLine('2× Adult, 18+, 1× Child'), '2 Adult, 18+ · 1 Child', 'commas inside a type name survive');
  assert.strictEqual(U.personasTxt(1), '1 pax'); assert.strictEqual(U.personasTxt(13), '13 pax');
});

test('UI: relative update time (min / h / días / date after 7 days)', () => {
  const t = Date.parse('2026-11-24T12:00:00'), at = x => t - x;
  assert.strictEqual(U.relAgo(at(20000), t), 'ahora');
  assert.strictEqual(U.relAgo(at(60000), t), 'hace 1 min');
  assert.strictEqual(U.relAgo(at(59 * 60000), t), 'hace 59 min');
  assert.strictEqual(U.relAgo(at(3600000), t), 'hace 1 h');
  assert.strictEqual(U.relAgo(at(23.9 * 3600000), t), 'hace 23 h');
  assert.strictEqual(U.relAgo(at(24 * 3600000), t), 'hace 1 día');
  assert.strictEqual(U.relAgo(at(3 * 86400000), t), 'hace 3 días');
  assert.strictEqual(U.relAgo(at(7 * 86400000), t), 'hace 7 días');
  assert.strictEqual(U.relAgo(at(8 * 86400000), t), 'lun. 16/nov 2026');
  assert.strictEqual(U.relAgo(t + 5000, t), 'ahora');
});

test('UI: advanceClock moves server time forward by the cached age (and over midnight)', () => {
  assert.deepStrictEqual({ ...U.advanceClock('2026-11-24', '10:15', 25 * 60000) }, { today: '2026-11-24', now: '10:40' });
  assert.deepStrictEqual({ ...U.advanceClock('2026-11-24', '23:30', 45 * 60000) }, { today: '2026-11-25', now: '00:15' });
  assert.deepStrictEqual({ ...U.advanceClock('2026-11-30', '08:00', 26 * 3600000) }, { today: '2026-12-01', now: '10:00' });
  assert.deepStrictEqual({ ...U.advanceClock('2026-11-24', '10:15', -5) }, { today: '2026-11-24', now: '10:15' });
});

const dep = o => Object.assign({ date: '2026-11-24', time: '10:00', end: '2026-11-24 13:00', bit: 'Sin bitácora', bookings: [{}] }, o);
test('UI: bitácora Ida/Regreso states — done / late (started / ended) / wait; no aplica', () => {
  const at = k => U.bitParts(dep({ bit: k.bit }), k.now);
  assert.deepStrictEqual({ ...at({ bit: 'Sin bitácora', now: '2026-11-24 09:00' }) }, { na: false, ida: 'wait', reg: 'wait' });
  assert.deepStrictEqual({ ...at({ bit: 'Sin bitácora', now: '2026-11-24 10:00' }) }, { na: false, ida: 'late', reg: 'wait' }, 'Ida overdue once the departure started');
  assert.deepStrictEqual({ ...at({ bit: 'Falta regreso', now: '2026-11-24 12:00' }) }, { na: false, ida: 'done', reg: 'wait' });
  assert.deepStrictEqual({ ...at({ bit: 'Falta regreso', now: '2026-11-24 13:01' }) }, { na: false, ida: 'done', reg: 'late' }, 'Regreso overdue once it ended');
  assert.deepStrictEqual({ ...at({ bit: 'Falta salida', now: '2026-11-24 14:00' }) }, { na: false, ida: 'late', reg: 'done' });
  assert.deepStrictEqual({ ...at({ bit: 'Completa', now: '2026-11-25 14:00' }) }, { na: false, ida: 'done', reg: 'done' });
  assert.strictEqual(at({ bit: 'No aplica', now: '2026-11-24 14:00' }).na, true);
  assert.strictEqual(U.bitParts(dep({ bit: 'Sin bitácora', bookings: [] }), '2026-11-24 14:00').na, true, 'no active bookings → nothing to log');
  assert.strictEqual(U.bitParts(dep({ end: '' , bit: 'Sin bitácora' }), '2026-11-24 10:30').reg, 'late', 'no end time → falls back to the start');
});

test('UI: money2 — net big (green, "est.") + "bruto" small when net known; gross big when pending', () => {
  const a = U.money2(2500, 2100, false), b = U.money2(2500, 2100, true), c = U.money2(2500, null), d = U.money2(2500, undefined), e = U.money2(undefined, 5);
  assert.ok(/class="mg">\$2,100</.test(a) && /<small>bruto<\/small> \$2,500/.test(a) && !/est\./.test(a));
  assert.ok(/class="mg">\$2,100 <em class="est">est\.<\/em>/.test(b));
  assert.ok(/class="mg">\$2,500</.test(c) && /neto pendiente/.test(c));
  assert.ok(/class="mg">\$2,500</.test(d) && !/mn/.test(d.replace('m2', '')), 'net hidden when undefined');
  assert.ok(/class="mg">\$5</.test(e) && /bruto<\/small> —/.test(e));
  assert.ok(/m2 big/.test(U.money2(1, 1, false, true)));
});

test('UI: cache keys are per user (hash of the PIN) and range; the PIN itself is not in the key', () => {
  const k = U.cacheKey('1234', '', ''), k2 = U.cacheKey('1235', '', ''), k3 = U.cacheKey('1234', '2026-11-01', '2026-12-01');
  assert.ok(k !== k2 && k !== k3 && !/1234/.test(k) && /^adv_ops_c:/.test(k));
  assert.strictEqual(k, U.cacheKey('1234', '', ''));
  assert.ok(U.CACHE_MAX === 2000000);
});

test('UI round 3: fhAvailUrl is the single URL builder; fhA opens a new tab safely and escapes', () => {
  assert.strictEqual(U.fhAvailUrl(258806, 9300, '2026-11-23'), 'https://fareharbor.com/thegaiaexperience/dashboard/bookings/grid/2026-11-23/?overlay=/items/258806/availabilities/9300/');
  assert.strictEqual(U.fhBookUrl('https://fareharbor.com/thegaiaexperience/dashboard/?overlay=/contacts/364756034/bookings/abc/', '2026-11-27'), 'https://fareharbor.com/thegaiaexperience/dashboard/bookings/grid/2026-11-27/?overlay=/contacts/364756034/bookings/abc/');
  const a = U.fhA('https://fareharbor.com/x?a=1&b="2"', 'FareHarbor');
  assert.ok(/href="https:\/\/fareharbor\.com\/x\?a=1&amp;b=&quot;2&quot;"/.test(a) && /target="_blank"/.test(a) && /rel="noopener"/.test(a) && />FareHarbor <span aria-hidden="true">↗<\/span><\/a>$/.test(a));
  assert.ok(/class="fhl gray"/.test(U.fhA('u', '', { gray: true })) && !/class="fhl"[^>]*>\s*u/.test(U.fhA('u', '')));
  assert.ok(/aria-label="Abrir"/.test(U.fhA('u', '', { label: 'Abrir' })));
});

test('UI round 3: warning count on the departure card (server alerts + crew without role + pay alerts); none → 0', () => {
  assert.strictEqual(U.depAlertN({ alerts: '', crew: [{ r: 'Capitán' }, { r: '', ext: true }] }), 0);
  assert.strictEqual(U.depAlertN({ alerts: 'a | b', crew: [{ r: '' }, { r: 'Guía', alert: 'Tarifa pendiente' }] }), 4);
  assert.strictEqual(U.depAlertN({ crew: [] }), 0);
});

test('UI round 3: remembered proveedor per product (first product with one wins; blank / "Sin proveedor" never stored; map not mutated)', () => {
  const m0 = { hie: 'Hielería Lago' };
  assert.strictEqual(U.supFor(m0, ['gas', 'hie']), 'Hielería Lago');
  assert.strictEqual(U.supFor(m0, ['gas']), '');
  assert.strictEqual(U.supFor(null, ['gas']), '');
  const m1 = U.supRemember(m0, ['cde', 'cda'], ' Cocina Doña Mari ');
  assert.deepStrictEqual({ ...m1 }, { hie: 'Hielería Lago', cde: 'Cocina Doña Mari', cda: 'Cocina Doña Mari' });
  assert.deepStrictEqual({ ...m0 }, { hie: 'Hielería Lago' });
  assert.deepStrictEqual({ ...U.supRemember(m0, ['gas'], '') }, { hie: 'Hielería Lago' });
  assert.deepStrictEqual({ ...U.supRemember(m0, ['gas'], 'Sin proveedor') }, { hie: 'Hielería Lago' });
});

test('round 4 UI: sin recurso, por revisar only for finished days, sections by time, filters, day counts', () => {
  const b = (pax) => ({ pax });
  const dep = (o) => Object.assign({ date: '2026-11-24', time: '10:00', end: '2026-11-24 13:00', tipo: 'compartido', bookings: [b(2)], res: [{ name: 'Barracuda' }], crew: [], alerts: '', rev: null }, o || {});
  assert.strictEqual(U.noRes(dep({ res: [] })), true);
  assert.strictEqual(U.noRes(dep({ res: [], bookings: [] })), false);
  assert.strictEqual(U.noRes(dep()), false);
  // server alert + client rule never double count
  assert.deepStrictEqual(Array.from(U.depAlerts(dep({ res: [], alerts: 'Sin recurso asignado | x' }))), ['x', 'Sin recurso asignado']);
  assert.strictEqual(U.depAlertN(dep({ res: [], alerts: 'Sin recurso asignado' })), 1);
  assert.strictEqual(U.depAlertN(dep({ alerts: 'Sin recurso asignado' })), 0, 'no bookings or has resource client side wins');
  // por revisar: only date < today and not revisado
  assert.strictEqual(U.needsReview(dep({ date: '2026-11-23' }), '2026-11-24'), true);
  assert.strictEqual(U.needsReview(dep({ date: '2026-11-23', rev: { by: 'x' } }), '2026-11-24'), false);
  assert.strictEqual(U.needsReview(dep(), '2026-11-24'), false);
  assert.strictEqual(U.needsReview(dep({ date: '2026-11-25' }), '2026-11-24'), false);
  // sections
  const T = '2026-11-24';
  assert.strictEqual(U.depSection(dep(), T, '09:59'), 'next');
  assert.strictEqual(U.depSection(dep(), T, '10:00'), 'live');
  assert.strictEqual(U.depSection(dep(), T, '12:59'), 'live');
  assert.strictEqual(U.depSection(dep(), T, '13:00'), 'done');
  assert.strictEqual(U.depSection(dep({ end: '' }), T, '12:59'), 'live', 'no end → 3 h');
  assert.strictEqual(U.depSection(dep({ end: '' }), T, '13:00'), 'done');
  assert.strictEqual(U.depSection(dep({ date: '2026-11-23' }), T, '00:01'), 'done');
  assert.strictEqual(U.depSection(dep({ date: '2026-11-25', time: '07:00' }), T, '23:59'), 'next');
  // filters
  const k = key => U.depFilter(key).test;
  const ds = [dep({ date: '2026-11-23' }), dep({ tipo: 'renta' }), dep({ res: [] }), dep({ date: '2026-11-23', rev: { by: 'x' } })];
  const pick = key => ds.map((d, i) => k(key)(d, { today: T }) ? i : -1).filter(i => i >= 0);
  assert.deepStrictEqual(pick('todas'), [0, 1, 2, 3]);
  assert.deepStrictEqual(pick('revisar'), [0]);
  assert.deepStrictEqual(pick('avisos'), [2]);
  assert.deepStrictEqual(pick('tours'), [0, 2, 3]);
  assert.deepStrictEqual(pick('rentas'), [1]);
  assert.deepStrictEqual(Array.from(U.DEP_FILTERS.map(f => f.label)), ['Todas', 'Por revisar', 'Con advertencias', 'Sin check-in', 'Tours', 'Rentas', 'Canceladas']);
  assert.strictEqual(U.depFilter('nope').key, 'todas');
  // counts: only departures with active bookings
  const c = JSON.parse(JSON.stringify(U.dayCounts([dep({ bookings: [b(3), b(2)] }), dep({ bookings: [] }), dep({ tipo: 'renta', bookings: [b(4)] }), dep({ tipo: 'renta', bookings: [] }), dep({ bookings: [b(1)] })])));
  assert.deepStrictEqual(c, { t: { n: 2, pax: 6 }, r: { n: 1, pax: 4 } });
});
