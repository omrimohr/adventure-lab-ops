// Beneficios de Afiliados: stamp rules, levels, boletos (vendedores.gs engine, pure)
const assert = require('assert'), path = require('path'), fs = require('fs'), vm = require('vm');
const { test } = require('./lib');
const src = fs.readFileSync(path.join(__dirname, '../apps-script/vendedores.gs'), 'utf8');
const ctx = { module: { exports: {} }, Utilities: {}, console };
vm.runInNewContext(src, ctx);
const V = ctx.module.exports;
const J = x => JSON.parse(JSON.stringify(x));
const cfg = V.vdCfgFromRows_([['inicio', '2026-12-01']]);
const tours = { 1: { tipo: 'compartido', barco: 'catamaran' }, 2: { tipo: 'privado', barco: 'sup' }, 3: { tipo: 'privado', barco: 'catamaran' }, 4: { tipo: 'renta', barco: 'kayak' }, 5: { tipo: 'compartido', barco: 'otro' } };
const sale = (fecha, item, pax, total, horas, pk) => ({ pk: pk || fecha + item + Math.random(), fecha, item: String(item), itemName: 'x', pax, total, horas: horas === undefined ? 3 : horas });

test('stamp kinds: shared 1/pax, private 4, catamaran 6, full-day rental 1/pax, short rental per 3, day pass 0, exceptions', () => {
  assert.deepStrictEqual(J(V.vdStampKind_(sale('2026-12-02', 1, 3, 0), tours[1], cfg)), { kind: 'compartido', sellos: 3 });
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 2, 2, 0), tours[2], cfg).sellos, 4);
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 3, 8, 0), tours[3], cfg).sellos, 6);
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 4, 2, 0, 8), tours[4], cfg).sellos, 2);
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 4, 2, 0, 2), tours[4], cfg).sellos, null);
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 5, 2, 0), tours[5], cfg).sellos, 0);
  const c2 = Object.assign({}, cfg, { sellos_excepciones: '1:9' });
  assert.strictEqual(V.vdStampKind_(sale('2026-12-02', 1, 2, 0), tours[1], c2).sellos, 9);
});

test('gift stamps: 8 to start, card of 22 for Bronce; boleto when full; gift stops after the first boleto', () => {
  const s = [sale('2026-12-03', 1, 10, 6000), sale('2026-12-05', 1, 4, 2400)]; // 8 + 14 = 22 → 1 boleto
  const r = V.vdCompute_(s, [], [], cfg, { start: '2026-12-01', today: '2026-12-10', tours });
  assert.strictEqual(r.saldo, 1);
  assert.strictEqual(r.card.sellos, 0);
  const r2 = V.vdCompute_(s, [], [], cfg, { start: '2026-12-01', today: '2027-01-05', tours });
  assert.strictEqual(r2.card.sellos, 0, 'January: no gift after the first boleto, card reset');
  const r3 = V.vdCompute_([sale('2026-12-03', 1, 5, 3000)], [], [], cfg, { start: '2026-12-01', today: '2027-01-05', tours });
  assert.strictEqual(r3.card.sellos, 8, 'gift comes back each month until the first boleto');
});

test('sales of today do not count yet (day not closed); short rentals 1 per 3 bookings', () => {
  const s = [sale('2026-12-10', 1, 5, 3000), sale('2026-12-02', 4, 1, 300, 1), sale('2026-12-03', 4, 1, 300, 1), sale('2026-12-04', 4, 1, 300, 1)];
  const r = V.vdCompute_(s, [], [], cfg, { start: '2026-12-01', today: '2026-12-10', tours });
  assert.strictEqual(r.card.sellos, 8 + 1);
});

test('levels: monthly review of the 2 previous months, all bonuses on a jump, drop max one level, 70% rule', () => {
  const big = [sale('2026-12-05', 2, 2, 40000), sale('2027-01-05', 2, 2, 40000)]; // 80k in Dec+Jan → Platino on Feb 1
  const r = V.vdCompute_(big, [], [], cfg, { start: '2026-12-01', today: '2027-02-10', tours });
  assert.strictEqual(r.nivel, 'Platino');
  assert.deepStrictEqual(J(r.bonos.map(b => b.nivel + b.monto)), ['Plata500', 'Oro1200', 'Platino3000']);
  assert.strictEqual(r.card.size, 15);
  // Dec 40k → Jan review (Dec only) = Oro; Feb: Dec+Jan = 40k → stays Oro; Mar: Jan+Feb = 0 → drop ONE level (Plata); Apr → Bronce
  const one = [sale('2026-12-05', 2, 2, 40000)];
  const lv = m => V.vdCompute_(one, [], [], cfg, { start: '2026-12-01', today: m, tours }).nivel;
  assert.deepStrictEqual(J(['2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10'].map(lv)), ['Oro', 'Oro', 'Plata', 'Bronce']);
  // bonus once per level per 12 months
  const again = V.vdCompute_(one.concat([sale('2027-04-05', 2, 2, 40000)]), [], [], cfg, { start: '2026-12-01', today: '2027-05-10', tours });
  assert.strictEqual(again.bonos.length, 2);
});

test('boletos expire after a year and canjes spend the oldest first', () => {
  const s = [sale('2026-12-03', 1, 14, 9000)];
  const exp = V.vdCompute_(s, [], [], cfg, { start: '2026-12-01', today: '2027-12-04', tours });
  assert.strictEqual(exp.saldo, 0);
  const sp = V.vdCompute_(s, [], [{ boletos: 1, estado: 'pendiente' }], cfg, { start: '2026-12-01', today: '2026-12-20', tours });
  assert.strictEqual(sp.saldo, 0);
  const an = V.vdCompute_(s, [], [{ boletos: 1, estado: 'anulado' }], cfg, { start: '2026-12-01', today: '2026-12-20', tours });
  assert.strictEqual(an.saldo, 1);
});

test('reto / referido stamps and attribution by the ID in the agent name', () => {
  const r = V.vdCompute_([], [{ fecha: '2026-12-04', sellos: 3, tipo: 'reto' }], [], cfg, { start: '2026-12-01', today: '2026-12-10', tours, refBonus: ['2026-12-05'] });
  assert.strictEqual(r.card.sellos, 8 + 3 + 3);
  assert.strictEqual(V.vdIdFromAgent_('Mariana López · V0012'), 'V-0012');
  assert.strictEqual(V.vdAgentName_('Mariana López', 'V-0012'), 'Mariana López · V0012');
  const sellers = { byId: { 'V-0012': {} }, byAgent: { 'abril agam': 'V-0003' } };
  assert.deepStrictEqual(J(V.vdAttribute_({ pk: '1', agente: 'Mariana López · V0012' }, {}, sellers)), { id: 'V-0012', via: 'id' });
  assert.deepStrictEqual(J(V.vdAttribute_({ pk: '2', agente: 'Abril Agam' }, {}, sellers)), { id: 'V-0003', via: 'nombre' });
  assert.deepStrictEqual(J(V.vdAttribute_({ pk: '3', agente: 'x' }, { 3: 'V-0012' }, sellers)), { id: 'V-0012', via: 'manual' });
});

test('sale row from a FareHarbor payload: agent object/string, OPS bookings skipped', () => {
  const b = { pk: 9, display_id: '#9', status: 'booked', affiliate_company: { name: 'Hotel Aires' }, agent: { name: 'Mariana López · V0012' }, customer_count: 3, receipt_total: 195000,
    availability: { start_at: '2026-12-03T09:00:00-0500', end_at: '2026-12-03T12:00:00-0500', item: { pk: 1, name: 'Shared Sailing Tour' } }, contact: { name: 'Ana' } };
  const r = V.vdSaleRow_(b, 'now');
  assert.deepStrictEqual([r[0], r[3], r[7], r[8], r[9], r[10]], ['9', '2026-12-03', 'Hotel Aires', 'Mariana López · V0012', 3, 1950]);
  assert.strictEqual(V.vdSaleRow_(Object.assign({}, b, { affiliate_company: { name: 'OPS · Bitácora' } }), 'now'), null);
  assert.strictEqual(V.vdAgentOf_({ agent: 'Abril' }), 'Abril');
  assert.strictEqual(V.vdAgentOf_({ agent: null }), '');
});

test('config validation', () => {
  assert.strictEqual(V.vdValidateCfg_('umbral_oro', '$35,000'), 35000);
  assert.throws(() => V.vdValidateCfg_('tarjeta_platino', '0'));
  assert.throws(() => V.vdValidateCfg_('temporada_alta', '20 dic'));
  assert.strictEqual(V.vdValidateCfg_('temporada_alta', '2026-12-20..2027-01-06'), '2026-12-20..2027-01-06');
  assert.throws(() => V.vdValidateCfg_('nope', 1));
});
