// Round 38: a realistic week of departures (buildDeps_ shape, only the fields the weekly report reads) shared by tests/round38.test.js and the demo.
// own-fleet shared + private tours, a shared tour on an EXTERNAL boat, a cancelled departure that kept money, a rental, a day pass.
const day = (l, n) => { const d = new Date(l + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
let seq = 0;
function dep(lunes, o) {
  seq++;
  const k = o.costs || {}, tot = k.tot !== undefined ? k.tot : (k.ev || 0) + (k.b || 0) + (k.h || 0) + (k.g || 0) + (k.f || 0) + (k.des || 0) + (k.cafe || 0) + (k.ca || 0) + (k.aj || 0);
  return Object.assign({ id: 'av' + seq, itemPk: String(o.itemPk || 1), date: day(lunes, o.d || 0), time: o.time || '09:00', end: '', item: o.item || 'Sunset Sail', tipo: o.tipo || 'compartido', barco: o.barco || 'catamaran',
    crew: [{ n: 'Juan', r: 'Capitán', alert: '' }], res: [{ name: 'Catamarán _ Huracán', n: 1 }], resKnown: true, bit: 'Completa', alerts: '', rev: { by: 'Omri' }, aj: [], nb: { ida: '', reg: '', monto: null }, cn: null,
    gross: 0, bookings: [] }, o, { costs: o.nocosts ? null : Object.assign({ b: 0, h: 0, g: 0, f: 0, des: 0, cafe: 0, ev: 0, ca: 0, aj: 0, ext: [] }, k, { tot: tot }) });
}
const bk = (pax, gross, net) => ({ pax: pax, gross: gross, net: net });
/** deps of the week starting `lunes`; scale > 1 makes costs higher (used for previous weeks) */
function week(lunes, scale) {
  scale = scale || 1; seq = 0;
  const S = v => Math.round(v * scale);
  return [
    dep(lunes, { d: 0, time: '09:00', item: 'Sunrise SUP Tour', itemPk: 11, barco: 'sup', gross: 1800, bookings: [bk(6, 1800, 1700)], costs: { ev: S(400), cafe: 90, des: 600, b: 0 } }),
    dep(lunes, { d: 0, time: '16:00', item: 'Sunset Sail Catamarán', itemPk: 12, gross: 5200, bookings: [bk(8, 3200, 3000), bk(4, 2000, 1880)], costs: { ev: S(1100), b: S(520), h: 40, g: S(650), f: 240, ca: 0 } }),
    dep(lunes, { d: 1, time: '10:00', item: 'Sunset Sail Catamarán', itemPk: 12, gross: 2600, bookings: [bk(5, 2600, 2440)], costs: { ev: S(1100), b: S(300), h: 40, g: S(650), f: 100 } }),
    dep(lunes, { d: 2, time: '11:00', item: 'Private Healing Boat Tour', itemPk: 13, tipo: 'privado', gross: 6500, bookings: [bk(4, 6500, 6100)], costs: { ev: S(900), b: S(260), g: S(400), f: 80, aj: 150 } }),
    dep(lunes, { d: 3, time: '09:00', item: 'Lagoon Tour Pontón', itemPk: 14, barco: 'ponton', gross: 4200, bookings: [bk(10, 4200, 3950)], costs: { ev: S(1000), b: S(480), g: S(1200), f: 200 } }),
    // external boat: the rental is a (higher) cost of the same tour
    dep(lunes, { d: 4, time: '10:00', item: 'Lagoon Tour Pontón', itemPk: 14, barco: 'ponton', gross: 3600, bookings: [bk(9, 3600, 3400)], crew: [{ n: 'Capitan Externo', r: 'Externo', ext: true, alert: '' }],
      costs: { ev: 0, b: S(430), f: 180, ca: 3500, ext: [{ barco: 'San Ángel', persona: 'Juan Pérez', monto: 3500 }] } }),
    dep(lunes, { d: 4, time: '16:00', item: 'Private Sunset Cormorán', itemPk: 15, tipo: 'privado', barco: 'ponton', gross: 7000, bookings: [bk(6, 7000, 6600)], costs: { ev: S(900), b: S(300), g: S(900), f: 120 } }),
    // fully cancelled: kept money counts in bruto / neto, never in tours / pax
    dep(lunes, { d: 5, time: '09:00', item: 'Sunset Sail Catamarán', itemPk: 12, gross: 0, bookings: [], cn: { all: true, n: 1, kept: 1000, net: 940, need: false, min: 600 }, costs: { ev: 0, tot: 0 } }),
    dep(lunes, { d: 5, time: '12:00', item: 'Renta Kayak', itemPk: 21, tipo: 'renta', barco: 'kayak', gross: 800, bookings: [bk(2, 800, 750)], costs: { ev: 0, tot: 0 } }),
    dep(lunes, { d: 6, time: '10:00', item: 'Yak Day Pass', itemPk: 31, barco: 'otro', gross: 500, bookings: [bk(5, 500, 470)], costs: { tot: 0 } })
  ];
}
module.exports = { week, day, dep, bk };
