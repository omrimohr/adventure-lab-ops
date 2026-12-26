// ============================================================================
// Beneficios de Afiliados — seller incentive app (docs/vendedores/).
// Own tabs "Vend · …" in the same Ops DB. Sales come from Raw (FareHarbor webhook
// payloads) by an incremental sync (vdSyncTick_, called from rebuildFinanzas every
// 15 min and from the admin screen). Nothing here touches the ops tabs.
// Sellers log in with WhatsApp + PIN (signed token); admin = ops user with role admin.
// ============================================================================

const VD = {
  VEND: 'Vend · Vendedores', VENT: 'Vend · Ventas', ASIG: 'Vend · Asignaciones', AFIL: 'Vend · Afiliados',
  CFG: 'Vend · Config', CAT: 'Vend · Catálogo', MOV: 'Vend · Movimientos', CANJ: 'Vend · Canjes',
  BONO: 'Vend · Bonos', AVISO: 'Vend · Avisos'
};
const VD_H = {
  VEND: ['ID', 'Nombre', 'WhatsApp', 'PIN (hash)', 'Afiliado', 'Agent name', 'Estado', 'Creado', 'Aprobado', 'Aprobado por', 'Invitado por', 'Hotel nuevo', 'Notas'],
  VENT: ['Booking pk', 'Display ID', 'Estado', 'Fecha', 'Hora', 'Item pk', 'Item', 'Afiliado', 'Agente', 'Personas', 'Total (MXN)', 'Inicio', 'Fin', 'Huésped', 'Creada', 'Actualizado'],
  ASIG: ['Booking pk', 'Vendedor ID', 'Por', 'Fecha', 'Nota'],
  AFIL: ['Afiliado', 'En programa', 'Visto primero', 'Notas'],
  CFG: ['Clave', 'Valor', 'Actualizado', 'Por'],
  CAT: ['ID', 'Premio', 'Boletos', 'Tipo', 'Vigencia (días)', 'Activo', 'Notas'],
  MOV: ['ID', 'Fecha', 'Vendedor ID', 'Tipo', 'Sellos', 'Concepto', 'Por', 'Anulado'],
  CANJ: ['ID', 'Fecha', 'Vendedor ID', 'Premio ID', 'Premio', 'Boletos', 'Código', 'Vence', 'Estado', 'Por', 'Nota', 'Actualizado'],
  BONO: ['ID', 'Vendedor ID', 'Nivel', 'Monto', 'Ganado', 'Banco', 'CLABE / cuenta', 'Titular', 'Estado', 'Actualizado', 'Por', 'Nota'],
  AVISO: ['ID', 'Fecha', 'Para', 'Tipo', 'Texto', 'Desde', 'Hasta', 'Por']
};
const VD_LEVELS = ['Bronce', 'Plata', 'Oro', 'Platino'];

// ---- Rules agreed 30 Nov 2026 (third partner meeting). Editable in Admin › Configuración. ----
const VD_CFG_DEFAULTS = {
  programa: 'Beneficios de Afiliados',
  inicio: '2026-12-01',                 // sales from this date count
  umbral_plata: 20000, umbral_oro: 35000, umbral_platino: 70000, // MXN in the 2 previous months
  meses_nivel: 2, bajar_pct: 70,        // drop one level (max 1 per month) if below 70% of the current threshold
  bono_plata: 500, bono_oro: 1200, bono_platino: 3000, // once per level per 12 months (all crossed levels)
  tarjeta_bronce: 22, tarjeta_plata: 20, tarjeta_oro: 18, tarjeta_platino: 15,
  sellos_regalo: 8,                     // each month until the first boleto
  sellos_compartido: 1,                 // per person: shared tours
  sellos_renta_full: 1,                 // per person: full-day rentals
  renta_full_horas: 4,                  // rental of at least N hours = full day
  renta_corta_cada: 3,                  // 1 stamp every N short-rental bookings
  sellos_privado: 4,                    // per booking: private paddle, Hobie, pontón, monocasco
  sellos_privado_catamaran: 6,          // per booking: private catamaran / La Ramona
  sellos_reto: 3, sellos_referido: 3,
  boleto_vigencia_dias: 365, codigo_vigencia_dias: 60,
  reserva_por_boleto: 300,
  vendedor_mes: 1500,
  visitas_bronce: 'una por tour compartido', visitas_plata: 1, visitas_oro: 2, visitas_platino: 2,
  acompanante_plata: 50, acompanante_oro: 50, acompanante_platino: 100, // % discount
  temporada_alta: '',                   // "2026-12-20..2027-01-06, 2027-03-28..2027-04-05"
  pago_dia: 'miércoles', pago_max_dias: 7,
  sellos_excepciones: '',               // "itemPk:n, itemPk:n" stamps per booking override
  link_reservar: 'https://fareharbor.com/login/', // where sellers book (their hotel's FareHarbor affiliate dashboard)
  whatsapp_reservas: '',                // Adventure Lab WhatsApp for "pedir la reserva" (10 digits)
  link_clientes: 'https://fareharbor.com/embeds/book/thegaiaexperience/items/?full-items=yes&ref={ref}', // {ref} = seller ID (V0012) — test that FareHarbor keeps it
  app_url: 'https://ops.adventurelab.mx/vendedores/'
};
const VD_CAT_SEED = [
  ['P01', '$200 en efectivo', 1, 'efectivo', 60, 'sí', ''],
  ['P02', 'Tour compartido de vela', 1, 'tour', 60, 'sí', ''],
  ['P03', 'Renta de kayak full day', 1, 'tour', 60, 'sí', ''],
  ['P04', 'Day Pass doble Carmelita', 1, 'externo', 60, 'sí', ''],
  ['P05', 'Masaje individual', 2, 'externo', 60, 'sí', ''],
  ['P06', 'Tour privado (pádel, pontón o velero)', 4, 'tour', 60, 'sí', ''],
  ['P07', 'GoPro', 30, 'externo', 60, 'no', 'precio por confirmar'],
  ['P08', 'Scooter eléctrico', 35, 'externo', 60, 'no', 'precio por confirmar'],
  ['P09', 'Bicicleta', 24, 'externo', 60, 'no', '~$7,000'],
  ['P10', 'Moto', 120, 'externo', 60, 'no', '~$35,000']
];
const VD_AFIL_SEED = ['Che Bacalar', 'Agam Hotel', 'Hotel Aires', 'Buena Onda', 'Casa Hormiga Hotel', 'Makaabá Eco-Boutique', 'Bakance',
  'Carolina Bacalar', 'Pura Vida', 'Airbnb Santiago', 'Mayan Playa', 'Hotel Oasis Bacalar', 'Tregua Bacalar', 'Diosa del Agua',
  'Azul Bacalar Property', 'Alma de Zorro', 'Ponte el Chaleco', 'Guarumbo Hostel Bacalar', 'Circulo Bacalar', 'Casa Chukum',
  'Sindicato de Taxistas Bacalar', 'Azul 36 Hotel', 'Asilé Hotel Boutique', 'Casa Ndomi', 'Picaflor Bacalar'];

// ============================ Pure helpers ============================
function vdNorm_(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
function vdSlug_(s) { return vdNorm_(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function vdPhone_(s) { const d = String(s || '').replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d; }
function vdNum_(v, d) { const n = Number(v); return (v === '' || v === null || v === undefined || isNaN(n)) ? d : n; }
function vdYmd_(v) { return v instanceof Date ? Utilities.formatDate(v, 'America/Cancun', 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
function vdAddDays_(ymd, n) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d) + n * 864e5).toISOString().slice(0, 10); }
function vdMonth_(ymd) { return String(ymd).slice(0, 7); }
function vdAddMonths_(ym, n) { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return y + '-' + String(m).padStart(2, '0'); }
function vdIdNum_(id) { const m = /V-?(\d{3,5})/i.exec(String(id || '')); return m ? Number(m[1]) : 0; }
function vdIdStr_(n) { return 'V-' + String(n).padStart(4, '0'); }
/** Agent name "Mariana López · V0012" → 'V-0012' ('' if no id inside). */
function vdIdFromAgent_(agent) { const m = /\bV-?(\d{4})\b/i.exec(String(agent || '')); return m ? 'V-' + m[1] : ''; }
function vdAgentName_(nombre, id) { return String(nombre || '').trim() + ' · ' + String(id).replace('-', ''); }
/** FareHarbor booking.agent: null | string | {name} */
function vdAgentOf_(b) { const a = b && b.agent; if (!a) return ''; if (typeof a === 'string') return a.trim(); return String(a.name || a.display_name || a.full_name || '').trim(); }

/** Config rows → object with defaults and typed numbers. */
function vdCfgFromRows_(rows) {
  const c = Object.assign({}, VD_CFG_DEFAULTS);
  (rows || []).forEach(r => {
    const k = String(r[0] || '').trim(); if (!k || !(k in VD_CFG_DEFAULTS)) return;
    const d = VD_CFG_DEFAULTS[k];
    c[k] = typeof d === 'number' ? vdNum_(r[1], d) : (r[1] instanceof Date ? vdYmd_(r[1]) : String(r[1] === undefined ? '' : r[1]));
  });
  return c;
}
function vdValidateCfg_(k, v) {
  if (!(k in VD_CFG_DEFAULTS)) throw new Error('Ajuste desconocido: ' + k);
  const d = VD_CFG_DEFAULTS[k];
  if (typeof d === 'number') {
    const n = Number(String(v).replace(/[$,\s]/g, ''));
    if (isNaN(n) || n < 0) throw new Error('Número inválido');
    if (/^tarjeta_/.test(k) && (n < 1 || n > 100)) throw new Error('La tarjeta debe tener entre 1 y 100 sellos');
    return n;
  }
  if (k === 'inicio' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim())) throw new Error('Fecha inválida (aaaa-mm-dd)');
  if (k === 'temporada_alta') { vdParseRanges_(v); }
  if (k === 'sellos_excepciones') { vdParseExc_(v); }
  return String(v === null || v === undefined ? '' : v).trim();
}
function vdParseRanges_(s) {
  return String(s || '').split(/[,;\n]/).map(x => x.trim()).filter(String).map(x => {
    const m = /^(\d{4}-\d{2}-\d{2})\s*(?:\.\.|a|–|-{2})\s*(\d{4}-\d{2}-\d{2})$/.exec(x);
    if (!m) throw new Error('Rango inválido: "' + x + '" (usa aaaa-mm-dd..aaaa-mm-dd)');
    return { d: m[1], h: m[2] };
  });
}
function vdParseExc_(s) {
  const out = {};
  String(s || '').split(/[,;\n]/).map(x => x.trim()).filter(String).forEach(x => {
    const m = /^(\d+)\s*[:=]\s*(\d+)$/.exec(x);
    if (!m) throw new Error('Excepción inválida: "' + x + '" (usa itemPk:sellos)');
    out[m[1]] = Number(m[2]);
  });
  return out;
}

/** Stamp kind of one sale: {kind, sellos (null for short rental: counted per 3 bookings)}. tour = Tours entry {tipo, barco}. */
function vdStampKind_(sale, tour, cfg) {
  const exc = vdParseExc_(cfg.sellos_excepciones);
  if (exc[String(sale.item)] !== undefined) return { kind: 'excepción', sellos: exc[String(sale.item)] };
  const tipo = String((tour && tour.tipo) || '').toLowerCase();
  const barco = String((tour && tour.barco) || '').toLowerCase();
  const name = vdNorm_(sale.itemName);
  if (barco === 'otro' || /day pass/.test(name)) return { kind: 'pase', sellos: 0 };
  if (tipo === 'renta' || /rental|renta/.test(name)) {
    const h = sale.horas;
    if (h !== null && h !== undefined && h >= cfg.renta_full_horas) return { kind: 'renta full day', sellos: cfg.sellos_renta_full * Math.max(1, sale.pax) };
    return { kind: 'renta corta', sellos: null };
  }
  if (tipo === 'privado' || /priva|rooftop|ponton privado|pontón privado/.test(name)) {
    const cat = barco === 'catamaran' || /catamaran|ramona|rooftop/.test(name);
    return { kind: cat ? 'privado catamarán' : 'privado', sellos: cat ? cfg.sellos_privado_catamaran : cfg.sellos_privado };
  }
  return { kind: 'compartido', sellos: cfg.sellos_compartido * Math.max(0, sale.pax) };
}
function vdThreshold_(lvl, cfg) { return lvl === 'Plata' ? cfg.umbral_plata : lvl === 'Oro' ? cfg.umbral_oro : lvl === 'Platino' ? cfg.umbral_platino : 0; }
function vdCardSize_(lvl, cfg) { return cfg['tarjeta_' + lvl.toLowerCase()] || 20; }
function vdBonus_(lvl, cfg) { return cfg['bono_' + lvl.toLowerCase()] || 0; }

/**
 * The engine (pure). One seller → full state.
 * sales: [{pk, fecha, total, item, itemName, pax, horas, display, huesped, estado}] already attributed to this seller, counted ones only
 * movs:  [{fecha, sellos, tipo, concepto}] extra stamps (reto, referido, manual)
 * canjes:[{boletos, estado}] (anulado ignored)
 * opts:  {start (yyyy-mm-dd joined / program start), today, tours, refBonus:[fecha…]}
 */
function vdCompute_(sales, movs, canjes, cfg, opts) {
  const today = opts.today, tours = opts.tours || {};
  const startM = vdMonth_(opts.start), curM = vdMonth_(today);
  const done = (sales || []).filter(s => s.fecha && s.fecha >= opts.start && s.fecha < today).sort((a, b) => (a.fecha + a.pk) < (b.fecha + b.pk) ? -1 : 1);
  const extra = (movs || []).filter(m => m.fecha && m.fecha >= opts.start && m.fecha <= today);
  (opts.refBonus || []).forEach(f => { if (f >= opts.start && f <= today) extra.push({ fecha: f, sellos: cfg.sellos_referido, tipo: 'referido', concepto: 'Trae a un amigo' }); });
  const salesBy = {}, extraBy = {};
  done.forEach(s => { s.st = vdStampKind_(s, tours[String(s.item)], cfg); (salesBy[vdMonth_(s.fecha)] = salesBy[vdMonth_(s.fecha)] || []).push(s); });
  extra.forEach(m => (extraBy[vdMonth_(m.fecha)] = extraBy[vdMonth_(m.fecha)] || []).push(m));
  const monthSales = m => (salesBy[m] || []).reduce((a, s) => a + s.total, 0);

  let lvl = 'Bronce', firstBoleto = false;
  const lastBonus = {}, bonos = [], boletos = [], history = [];
  let card = null;
  for (let m = startM, guard = 0; m <= curM && guard < 240; m = vdAddMonths_(m, 1), guard++) {
    // --- monthly level review (not in the first month) ---
    let ventas2 = 0;
    for (let i = 1; i <= cfg.meses_nivel; i++) { const pm = vdAddMonths_(m, -i); if (pm >= startM) ventas2 += monthSales(pm); }
    const prev = lvl;
    if (m > startM) {
      let tgt = 'Bronce';
      VD_LEVELS.forEach(L => { if (L !== 'Bronce' && ventas2 >= vdThreshold_(L, cfg)) tgt = L; });
      if (VD_LEVELS.indexOf(tgt) > VD_LEVELS.indexOf(lvl)) {
        for (let k = VD_LEVELS.indexOf(lvl) + 1; k <= VD_LEVELS.indexOf(tgt); k++) {
          const L = VD_LEVELS[k], f = m + '-01';
          if (!lastBonus[L] || vdAddDays_(lastBonus[L], 365) <= f) { lastBonus[L] = f; bonos.push({ nivel: L, monto: vdBonus_(L, cfg), fecha: f }); }
        }
        lvl = tgt;
      } else if (lvl !== 'Bronce' && ventas2 < vdThreshold_(lvl, cfg) * cfg.bajar_pct / 100) {
        lvl = VD_LEVELS[VD_LEVELS.indexOf(lvl) - 1];
      }
    }
    // --- card of the month (resets monthly; gift stamps until the first boleto) ---
    const size = vdCardSize_(lvl, cfg);
    let st = firstBoleto ? 0 : cfg.sellos_regalo, regalo = !firstBoleto ? cfg.sellos_regalo : 0, short = 0;
    const events = [];
    (salesBy[m] || []).forEach(s => events.push({ f: s.fecha, s }));
    (extraBy[m] || []).forEach(x => events.push({ f: x.fecha, x }));
    events.sort((a, b) => a.f < b.f ? -1 : a.f > b.f ? 1 : 0);
    const filled = [];
    events.forEach(e => {
      let add = 0;
      if (e.s) {
        if (e.s.st.sellos === null) { short++; if (short % cfg.renta_corta_cada === 0) add = 1; }
        else add = e.s.st.sellos;
        e.s.sellos = e.s.st.sellos === null ? (short % cfg.renta_corta_cada === 0 ? 1 : 0) : e.s.st.sellos;
        e.s.tipoSello = e.s.st.kind;
      } else add = e.x.sellos;
      st += add;
      while (st >= size) {
        st -= size; firstBoleto = true;
        const b = { ganado: e.f, vence: vdAddDays_(e.f, cfg.boleto_vigencia_dias), nivel: lvl };
        boletos.push(b); filled.push(b);
      }
    });
    history.push({ mes: m, nivel: lvl, prev, ventas: monthSales(m), ventas2, boletos: filled.length });
    if (m === curM) card = { size, sellos: st, regalo, nivel: lvl, shortPend: short % cfg.renta_corta_cada, faltan: size - st };
  }
  // --- boleto balance: not expired, minus spent (oldest first) ---
  let spent = (canjes || []).filter(c => !/anul/i.test(c.estado)).reduce((a, c) => a + vdNum_(c.boletos, 0), 0);
  const vivos = [];
  boletos.forEach(b => {
    if (spent > 0) { spent--; b.usado = true; return; }
    if (b.vence <= today) { b.vencido = true; return; }
    vivos.push(b);
  });
  // --- level progress (sales of the current + previous month = what the next review looks at) ---
  const next = VD_LEVELS[Math.min(3, VD_LEVELS.indexOf(lvl) + 1)];
  let ventasVentana = 0;
  for (let i = 0; i < cfg.meses_nivel; i++) { const pm = vdAddMonths_(curM, -i); if (pm >= startM) ventasVentana += monthSales(pm); }
  const curThr = vdThreshold_(lvl, cfg);
  return {
    nivel: lvl, card, saldo: vivos.length,
    proximoVence: vivos.length ? vivos[0].vence : '',
    boletos: boletos.map(b => ({ ganado: b.ganado, vence: b.vence, estado: b.usado ? 'usado' : b.vencido ? 'vencido' : 'disponible' })),
    bonos, history,
    progreso: {
      siguiente: lvl === 'Platino' ? '' : next, meta: lvl === 'Platino' ? curThr : vdThreshold_(next, cfg), ventas: ventasVentana,
      mantener: lvl === 'Bronce' ? 0 : Math.round(curThr * cfg.bajar_pct / 100), revision: vdAddMonths_(curM, 1) + '-01'
    },
    ventasMes: monthSales(curM),
    ventas: done.slice(-60).reverse().map(s => ({ pk: s.pk, display: s.display, fecha: s.fecha, item: s.itemName, huesped: s.huesped, pax: s.pax, total: s.total, sellos: s.sellos, tipo: s.tipoSello }))
      .concat([])
  };
}

/** Sale attribution: manual assignment wins, then the id inside the agent name, then an exact agent-name match of an active seller. */
function vdAttribute_(sale, asig, sellers) {
  if (asig[String(sale.pk)]) return { id: asig[String(sale.pk)], via: 'manual' };
  const id = vdIdFromAgent_(sale.agente);
  if (id && sellers.byId[id]) return { id, via: 'id' };
  const n = vdNorm_(sale.agente);
  if (n && sellers.byAgent[n]) return { id: sellers.byAgent[n], via: 'nombre' };
  return { id: '', via: '' };
}

/** HMAC token: id.exp.sig */
function vdSign_(id, exp, secret) {
  const raw = Utilities.computeHmacSha256Signature(id + '.' + exp, secret);
  return Utilities.base64EncodeWebSafe(raw).replace(/=+$/, '');
}
function vdPinHash_(pin, salt) {
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pin);
  return Utilities.base64Encode(raw);
}

// ============================ Sheet access ============================
function vdSh_(ss, key) { return sheet_(ss, VD[key], VD_H[key]); }
function vdRows_(ss, key) { return readTab_(ss, VD[key], VD_H[key]); }
function vdSecret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('VD_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('VD_SECRET', s); }
  return s;
}
const VD_URL_VIEJA = 'https://omrimohr.github.io/adventure-lab-ops/vendedores/'; // round 150: address before ops.adventurelab.mx
const VD_ENS_V = '3'; // bump when VD_CFG_DEFAULTS / seeds change
function vdEnsure_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('VD_ENS') === VD_ENS_V && sheetByName_(ss, VD.AVISO)) return;
  const lock = LockService.getScriptLock(), had = lock.hasLock();
  if (!had) lock.waitLock(20000);
  try { vdEnsureNow_(ss); props.setProperty('VD_ENS', VD_ENS_V); } finally { if (!had) lock.releaseLock(); }
}
function vdEnsureNow_(ss) {
  const cfg = sheetByName_(ss, VD.CFG);
  if (!cfg) {
    const rows = Object.keys(VD_CFG_DEFAULTS).map(k => [k, VD_CFG_DEFAULTS[k], new Date(), 'inicial']);
    seedTab_(ss, VD.CFG, VD_H.CFG, rows);
    sheetByName_(ss, VD.CFG).getRange(2, 2, rows.length, 1).setNumberFormat('@').setValues(rows.map(r => [String(r[1])]));
  } else { // new keys added later
    const have = {}; readTab_(ss, VD.CFG, VD_H.CFG).forEach((r, i) => {
      have[r[0]] = 1;
      if (r[0] === 'app_url' && String(r[1]).trim() === VD_URL_VIEJA) cfg.getRange(i + 2, 2, 1, 3).setValues([[VD_CFG_DEFAULTS.app_url, new Date(), 'Round 150']]); // only the old default; an address typed by hand stays
    });
    Object.keys(VD_CFG_DEFAULTS).forEach(k => { if (!have[k]) cfg.appendRow([k, String(VD_CFG_DEFAULTS[k]), new Date(), 'inicial']); });
  }
  seedTab_(ss, VD.CAT, VD_H.CAT, VD_CAT_SEED);
  seedTab_(ss, VD.AFIL, VD_H.AFIL, VD_AFIL_SEED.map(a => [a, 'sí', new Date(), '']));
  ['VEND', 'VENT', 'ASIG', 'MOV', 'CANJ', 'BONO', 'AVISO'].forEach(k => vdSh_(ss, k));
}
function vdCfg_(ss) { return vdCfgFromRows_(vdRows_(ss, 'CFG')); }
function vdToursMap_(ss) {
  const t = loadTours_(ss), out = {};
  Object.keys(t).forEach(k => out[k] = { tipo: t[k].tipo, barco: String(t[k].barco || '').toLowerCase(), nombre: t[k].nombre });
  return out;
}
function vdSellers_(rows) {
  const byId = {}, byAgent = {}, byPhone = {}, list = [];
  rows.forEach((r, i) => {
    if (!r[0]) return;
    const s = { id: String(r[0]), nombre: String(r[1]), whatsapp: vdPhone_(r[2]), pinh: String(r[3]), afiliado: String(r[4]), agent: String(r[5]),
      estado: String(r[6] || 'pendiente'), creado: vdYmd_(r[7]), aprobado: vdYmd_(r[8]), aprobadoPor: String(r[9] || ''), invitadoPor: String(r[10] || ''),
      hotelNuevo: String(r[11] || ''), notas: String(r[12] || ''), row: i + 2 };
    list.push(s); byId[s.id] = s; if (s.whatsapp) byPhone[s.whatsapp] = s;
    if (s.agent && s.estado === 'activo') byAgent[vdNorm_(s.agent)] = s.id;
  });
  return { list, byId, byAgent, byPhone };
}
function vdSalesFromRows_(rows) {
  return rows.filter(r => r[0]).map(r => {
    const ini = String(r[11] || ''), fin = String(r[12] || '');
    const h = ini && fin ? (new Date(fin) - new Date(ini)) / 36e5 : null;
    return { pk: String(r[0]), display: String(r[1]), estado: String(r[2]), fecha: vdYmd_(r[3]), hora: String(r[4]), item: String(r[5]), itemName: String(r[6]),
      afiliado: String(r[7]), agente: String(r[8]), pax: vdNum_(r[9], 0), total: vdNum_(r[10], 0), horas: (h === null || isNaN(h)) ? null : h, huesped: String(r[13]) };
  });
}

// ============================ Sync from Raw ============================
/** Pure: FareHarbor booking → Ventas row (null for OPS / no pk). */
function vdSaleRow_(b, now) {
  if (!b || !b.pk) return null;
  const av = b.availability || {}, item = av.item || {};
  const aff = (b.affiliate_company && b.affiliate_company.name) || '';
  if (/^ops\b|bit[aá]cora/i.test(aff)) return null;
  const pax = vdNum_(b.customer_count, (b.customers || []).length);
  const fecha = String(av.start_at || '').slice(0, 10);
  return [String(b.pk), String(b.display_id || '').replace('#', ''), String(b.status || ''), fecha, String(av.start_at || '').slice(11, 16),
    String(item.pk || ''), String(item.name || ''), aff, vdAgentOf_(b), pax, vdNum_(b.receipt_total, 0) / 100,
    String(av.start_at || ''), String(av.end_at || ''), String((b.contact && b.contact.name) || ''), String(b.created_at || ''), now];
}
/** Incremental: reads Raw rows after the pointer (time-capped) and upserts Vend · Ventas. Only affiliate bookings are kept. */
function vdSyncTick_(ss, maxMs) {
  ss = ss || SpreadsheetApp.getActiveSpreadsheet();
  vdEnsure_(ss);
  const t0 = Date.now(), cap = maxMs || 60000;
  const props = PropertiesService.getScriptProperties();
  let ptr = Number(props.getProperty('VD_RAW_PTR') || 1); // last processed sheet row
  const raw = sheetByName_(ss, 'Raw'); if (!raw) return { ok: true, nuevos: 0 };
  const last = raw.getLastRow(); if (last <= ptr) return { ok: true, nuevos: 0, pendientes: 0 };
  const vent = vdSh_(ss, 'VENT');
  const idx = {}; const vrows = vent.getLastRow() > 1 ? vent.getRange(2, 1, vent.getLastRow() - 1, 1).getValues() : [];
  vrows.forEach((r, i) => idx[String(r[0])] = i + 2);
  const afil = {}; vdRows_(ss, 'AFIL').forEach(r => afil[vdNorm_(r[0])] = 1);
  const newAff = {};
  const upd = {}, app = [];
  let n = 0;
  const step = 200;
  while (ptr < last && Date.now() - t0 < cap) {
    const to = Math.min(last, ptr + step);
    const vals = raw.getRange(ptr + 1, 1, to - ptr, 12).getValues();
    for (let i = 0; i < vals.length; i++) {
      if (Date.now() - t0 > cap) { ptr += i; vals.length = 0; break; }
      const r = vals[i];
      if (r[2] === 'sí') continue; // duplicate payload
      let cell = String(r[11] || ''), body = cell;
      try {
        if (cell.indexOf('DRIVE:') === 0) {
          // only affiliate bookings matter; big payloads are almost always OPS bitácora bookings → read anyway (cheap enough)
          body = (typeof rawDriveText_ === 'function') ? rawDriveText_(cell.slice(6)) : DriveApp.getFileById(cell.slice(6)).getBlob().getDataAsString();
        }
        const p = JSON.parse(body); const b = p.booking || {};
        if (!b.affiliate_company) continue;
        const row = vdSaleRow_(b, new Date()); if (!row) continue;
        const k = row[0];
        if (idx[k]) upd[idx[k]] = row; else { const j = app.findIndex(a => a[0] === k); if (j >= 0) app[j] = row; else app.push(row); }
        const an = vdNorm_(row[7]); if (an && !afil[an]) newAff[an] = row[7];
        n++;
      } catch (e) { /* unreadable payload: skip */ }
    }
    if (vals.length) ptr = to;
  }
  Object.keys(upd).forEach(rn => vent.getRange(Number(rn), 1, 1, VD_H.VENT.length).setValues([upd[rn]]));
  if (app.length) vent.getRange(vent.getLastRow() + 1, 1, app.length, VD_H.VENT.length).setValues(app);
  const af = vdSh_(ss, 'AFIL');
  Object.keys(newAff).forEach(k => af.appendRow([newAff[k], 'no', new Date(), 'nuevo: revisar']));
  props.setProperty('VD_RAW_PTR', String(ptr));
  props.setProperty('VD_SYNC_AT', new Date().toISOString());
  return { ok: true, nuevos: n, pendientes: Math.max(0, last - ptr) };
}

// ============================ Shared load ============================
function vdLoad_(ss) {
  vdEnsure_(ss);
  const cfg = vdCfg_(ss);
  const sellers = vdSellers_(vdRows_(ss, 'VEND'));
  const asig = {}; vdRows_(ss, 'ASIG').forEach(r => { if (r[0]) asig[String(r[0])] = String(r[1]); });
  const inProg = {}; vdRows_(ss, 'AFIL').forEach(r => { if (r[0] && /^s/i.test(String(r[1]))) inProg[vdNorm_(r[0])] = 1; });
  const sales = vdSalesFromRows_(vdRows_(ss, 'VENT')).filter(s => /^booked$/i.test(s.estado) && s.fecha >= cfg.inicio);
  const by = {}, sinDueno = [];
  sales.forEach(s => {
    const a = vdAttribute_(s, asig, sellers);
    if (a.id) { s.via = a.via; (by[a.id] = by[a.id] || []).push(s); }
    else if (inProg[vdNorm_(s.afiliado)]) sinDueno.push(s);
  });
  const movs = {}; vdRows_(ss, 'MOV').forEach(r => { if (r[0] && !/^s/i.test(String(r[7]))) (movs[String(r[2])] = movs[String(r[2])] || []).push({ id: String(r[0]), fecha: vdYmd_(r[1]), tipo: String(r[3]), sellos: vdNum_(r[4], 0), concepto: String(r[5]) }); });
  const canjes = vdRows_(ss, 'CANJ').filter(r => r[0]).map(r => ({ id: String(r[0]), fecha: vdYmd_(r[1]), vid: String(r[2]), premioId: String(r[3]), premio: String(r[4]), boletos: vdNum_(r[5], 0), codigo: String(r[6]), vence: vdYmd_(r[7]), estado: String(r[8]), por: String(r[9]), nota: String(r[10]) }));
  const bonos = vdRows_(ss, 'BONO').filter(r => r[0]).map(r => ({ id: String(r[0]), vid: String(r[1]), nivel: String(r[2]), monto: vdNum_(r[3], 0), ganado: vdYmd_(r[4]), banco: String(r[5]), cuenta: String(r[6]), titular: String(r[7]), estado: String(r[8]), por: String(r[10]) }));
  const cat = vdRows_(ss, 'CAT').filter(r => r[0]).map(r => ({ id: String(r[0]), premio: String(r[1]), boletos: vdNum_(r[2], 1), tipo: String(r[3]), vigencia: vdNum_(r[4], cfg.codigo_vigencia_dias), activo: /^s/i.test(String(r[5])), notas: String(r[6]) }));
  const avisos = vdRows_(ss, 'AVISO').filter(r => r[0]).map(r => ({ id: String(r[0]), fecha: vdYmd_(r[1]), para: String(r[2]), tipo: String(r[3]), texto: String(r[4]), desde: vdYmd_(r[5]), hasta: vdYmd_(r[6]) }));
  return { cfg, sellers, sales, by, sinDueno, movs, canjes, bonos, cat, avisos, tours: vdToursMap_(ss), afiliados: vdRows_(ss, 'AFIL').filter(r => r[0]).map(r => ({ nombre: String(r[0]), en: /^s/i.test(String(r[1])), notas: String(r[3] || '') })) };
}
/** Full state of one seller (engine + wallet). */
function vdStateOf_(D, s, today) {
  const start = [D.cfg.inicio, s.aprobado || s.creado || D.cfg.inicio].sort().pop();
  // referral: +3 to both when the invitee's first counted sale happens
  const firstSale = id => { const l = (D.by[id] || []).filter(x => x.fecha >= start && x.fecha < today).map(x => x.fecha).sort(); return l[0] || ''; };
  const refBonus = [];
  if (s.invitadoPor) { const f = firstSale(s.id); if (f) refBonus.push(f); }
  D.sellers.list.filter(o => o.invitadoPor === s.id && o.estado === 'activo').forEach(o => { const f = firstSale(o.id); if (f) refBonus.push(f); });
  const mine = D.canjes.filter(c => c.vid === s.id);
  const st = vdCompute_(D.by[s.id] || [], D.movs[s.id] || [], mine.filter(c => c.boletos > 0), D.cfg, { start, today, tours: D.tours, refBonus });
  const pedidos = D.bonos.filter(b => b.vid === s.id);
  st.bonos = st.bonos.map(b => { const p = pedidos.find(x => x.nivel === b.nivel && x.ganado === b.fecha); return Object.assign(b, { estado: p ? p.estado : 'por cobrar', id: p ? p.id : '' }); });
  st.canjes = mine.slice().reverse();
  st.invitados = D.sellers.list.filter(o => o.invitadoPor === s.id).map(o => ({ nombre: o.nombre.split(' ')[0], vendio: !!firstSale(o.id) }));
  return st;
}
function vdRanking_(D, month, today) {
  return D.sellers.list.filter(s => s.estado === 'activo').map(s => ({ id: s.id, nombre: s.nombre, afiliado: s.afiliado,
    ventas: (D.by[s.id] || []).filter(x => vdMonth_(x.fecha) === month && x.fecha < today).reduce((a, x) => a + x.total, 0) }))
    .filter(r => r.ventas > 0).sort((a, b) => b.ventas - a.ventas);
}
function vdToday_() { return Utilities.formatDate(new Date(), 'America/Cancun', 'yyyy-MM-dd'); }
function vdLock_(fn) { const l = LockService.getScriptLock(), had = l.hasLock(); if (!had) l.waitLock(20000); try { return fn(); } finally { if (!had) l.releaseLock(); } }
function vdNextId_(sh, prefix) { return prefix + String(sh.getLastRow()).padStart(4, '0') + Utilities.getUuid().slice(0, 4).toUpperCase(); }

// ============================ Seller API ============================
function vdAuth_(token) {
  const m = /^(V-\d{4})\.(\d+)\.(.+)$/.exec(String(token || ''));
  if (!m || Number(m[2]) < Date.now() || vdSign_(m[1], m[2], vdSecret_()) !== m[3]) throw new Error('SESION');
  return m[1];
}
function vdTokenFor_(id) { const exp = String(Date.now() + 120 * 864e5); return id + '.' + exp + '.' + vdSign_(id, exp, vdSecret_()); }

/** Public info for the sign-up screen: program name + hotels in the program. */
function vdPublico(h) {
  const ss = ss_(); vdEnsure_(ss);
  const cfg = vdCfg_(ss);
  const hoteles = vdRows_(ss, 'AFIL').filter(r => r[0] && /^s/i.test(String(r[1]))).map(r => ({ nombre: String(r[0]), slug: vdSlug_(r[0]) })).sort((a, b) => a.nombre < b.nombre ? -1 : 1);
  const hotel = h ? (hoteles.find(x => x.slug === vdSlug_(h)) || null) : null;
  return { programa: cfg.programa, regalo: cfg.sellos_regalo, hoteles, hotel };
}
function vdRegistro(p) {
  p = p || {};
  const nombre = String(p.nombre || '').replace(/\s+/g, ' ').trim();
  const wa = vdPhone_(p.whatsapp), pin = String(p.pin || '');
  if (nombre.split(' ').length < 2) throw new Error('Escribe nombre y apellido');
  if (wa.length !== 10) throw new Error('WhatsApp de 10 dígitos');
  if (!/^\d{4}$/.test(pin)) throw new Error('El PIN son 4 números');
  const hotel = String(p.hotel || '').trim(); if (!hotel) throw new Error('Elige tu hotel');
  return vdLock_(() => {
    const ss = ss_(); vdEnsure_(ss);
    const S = vdSellers_(vdRows_(ss, 'VEND'));
    if (S.byPhone[wa] && S.byPhone[wa].estado !== 'rechazado') throw new Error('Ese WhatsApp ya está registrado. Entra con tu PIN.');
    const known = vdRows_(ss, 'AFIL').some(r => vdNorm_(r[0]) === vdNorm_(hotel));
    const n = S.list.reduce((a, s) => Math.max(a, vdIdNum_(s.id)), 0) + 1;
    const id = vdIdStr_(n), salt = id;
    const ref = /^V-?\d{4}$/i.test(String(p.ref || '')) ? 'V-' + String(p.ref).replace(/\D/g, '').padStart(4, '0') : '';
    vdSh_(ss, 'VEND').appendRow([id, nombre, "'" + wa, vdPinHash_(pin, salt), hotel, vdAgentName_(nombre, id), 'pendiente', new Date(), '', '', S.byId[ref] ? ref : '', known ? '' : 'sí', '']);
    return { ok: true, id, nombre: nombre.split(' ')[0], agent: vdAgentName_(nombre, id) };
  });
}
function vdLogin(whatsapp, pin) {
  guard_();
  const ss = ss_(); vdEnsure_(ss);
  const S = vdSellers_(vdRows_(ss, 'VEND'));
  const s = S.byPhone[vdPhone_(whatsapp)];
  if (!s || s.pinh !== vdPinHash_(String(pin || ''), s.id)) { bad_(); throw new Error('WhatsApp o PIN incorrecto'); }
  if (s.estado === 'rechazado' || s.estado === 'baja') throw new Error('Tu cuenta no está activa. Escríbenos por WhatsApp.');
  return { ok: true, token: vdTokenFor_(s.id), id: s.id, estado: s.estado };
}
function vdMe(token) {
  const id = vdAuth_(token);
  const ss = ss_(); const D = vdLoad_(ss); const s = D.sellers.byId[id];
  if (!s) throw new Error('SESION');
  const today = vdToday_();
  const base = { id: s.id, nombre: s.nombre, primer: s.nombre.split(' ')[0], afiliado: s.afiliado, agent: s.agent, estado: s.estado, programa: D.cfg.programa };
  if (s.estado !== 'activo') return Object.assign(base, { pendiente: true });
  const st = vdStateOf_(D, s, today);
  const mes = vdMonth_(today), prevMes = vdAddMonths_(mes, -1);
  const rank = vdRanking_(D, mes, today);
  const myPos = rank.findIndex(r => r.id === s.id);
  const lastWin = vdRanking_(D, prevMes, today)[0];
  const cfg = D.cfg;
  const reglas = {
    sellos: [
      { t: 'Tour compartido (pádel, vela, pontón)', s: cfg.sellos_compartido + ' por persona' },
      { t: 'Renta full day', s: cfg.sellos_renta_full + ' por persona' },
      { t: 'Renta de 1–2 horas', s: '1 cada ' + cfg.renta_corta_cada + ' reservas' },
      { t: 'Privado de pádel, Hobie Cat, pontón o monocasco', s: cfg.sellos_privado + ' por reserva' },
      { t: 'Privado de catamarán o La Ramona', s: cfg.sellos_privado_catamaran + ' por reserva' },
      { t: 'Reto de la semana', s: '+' + cfg.sellos_reto }, { t: 'Trae a un amigo', s: '+' + cfg.sellos_referido + ' cada uno' }],
    niveles: VD_LEVELS.map(L => ({ n: L, meta: vdThreshold_(L, cfg), bono: vdBonus_(L, cfg), tarjeta: vdCardSize_(L, cfg),
      visitas: L === 'Bronce' ? cfg.visitas_bronce : cfg['visitas_' + L.toLowerCase()] + ' al mes', acomp: L === 'Bronce' ? 0 : cfg['acompanante_' + L.toLowerCase()] })),
    links: { reservar: cfg.link_reservar, whatsapp: cfg.whatsapp_reservas, clientes: String(cfg.link_clientes || '').replace('{ref}', s.id.replace('-', '')), app: cfg.app_url },
    meses: cfg.meses_nivel, bajar: cfg.bajar_pct, vigencia: cfg.boleto_vigencia_dias, codigo: cfg.codigo_vigencia_dias, vdm: cfg.vendedor_mes, pago: cfg.pago_dia, pagoMax: cfg.pago_max_dias
  };
  const avisos = D.avisos.filter(a => (a.para === 'todos' || a.para === s.id) && (!a.desde || a.desde <= today) && (!a.hasta || a.hasta >= today)).reverse();
  const reto = avisos.find(a => a.tipo === 'reto') || null;
  return Object.assign(base, {
    st, reglas, avisos, reto,
    catalogo: D.cat.filter(c => c.activo).map(c => ({ id: c.id, premio: c.premio, boletos: c.boletos, tipo: c.tipo })),
    ranking: { premio: cfg.vendedor_mes, yo: myPos >= 0 ? myPos + 1 : null, top: rank.slice(0, 5).map((r, i) => ({ pos: i + 1, yo: r.id === s.id, ventas: r.ventas })),
      ganadorAnterior: lastWin ? (lastWin.id === s.id ? 'Tú' : lastWin.nombre.split(' ')[0]) : '' },
    link: { ref: s.id.replace('-', '') }
  });
}
function vdCanjear(token, premioId) {
  const id = vdAuth_(token);
  return vdLock_(() => {
    const ss = ss_(); const D = vdLoad_(ss); const s = D.sellers.byId[id];
    if (!s || s.estado !== 'activo') throw new Error('Cuenta no activa');
    const p = D.cat.find(c => c.id === String(premioId) && c.activo); if (!p) throw new Error('Premio no disponible');
    const st = vdStateOf_(D, s, vdToday_());
    if (st.saldo < p.boletos) throw new Error('Te faltan ' + (p.boletos - st.saldo) + ' boletos');
    const cid = 'C' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const code = 'AL' + Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
    const vence = vdAddDays_(vdToday_(), p.vigencia || D.cfg.codigo_vigencia_dias);
    vdSh_(ss, 'CANJ').appendRow([cid, new Date(), id, p.id, p.premio, p.boletos, code, vence, 'pendiente', '', '', new Date()]);
    return { ok: true, codigo: code, vence, premio: p.premio };
  });
}
/** Visit request (level benefit): no boletos; team confirms. */
function vdPedirVisita(token, nota) {
  const id = vdAuth_(token);
  return vdLock_(() => {
    const ss = ss_(); const D = vdLoad_(ss); const s = D.sellers.byId[id];
    if (!s || s.estado !== 'activo') throw new Error('Cuenta no activa');
    const st = vdStateOf_(D, s, vdToday_()), L = st.nivel, mes = vdMonth_(vdToday_());
    const usadas = D.canjes.filter(c => c.vid === id && c.premioId === 'VISITA' && !/anul/i.test(c.estado) && (L === 'Bronce' || vdMonth_(c.fecha) === mes)).length;
    const max = L === 'Bronce' ? 99 : vdNum_(D.cfg['visitas_' + L.toLowerCase()], 0);
    if (usadas >= max) throw new Error('Ya usaste tus visitas de este mes');
    const cid = 'C' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const acomp = L === 'Bronce' ? '' : ' · acompañante ' + D.cfg['acompanante_' + L.toLowerCase()] + '% desc.';
    vdSh_(ss, 'CANJ').appendRow([cid, new Date(), id, 'VISITA', 'Visita (' + L + ')' + acomp, 0, '', vdAddDays_(vdToday_(), D.cfg.codigo_vigencia_dias), 'pendiente', '', String(nota || '').slice(0, 200), new Date()]);
    return { ok: true };
  });
}
function vdPedirBono(token, nivel, banco, cuenta, titular) {
  const id = vdAuth_(token);
  if (!String(cuenta || '').replace(/\D/g, '').length || !String(titular || '').trim()) throw new Error('Completa los datos de la cuenta');
  return vdLock_(() => {
    const ss = ss_(); const D = vdLoad_(ss); const s = D.sellers.byId[id];
    const st = vdStateOf_(D, s, vdToday_());
    const b = st.bonos.find(x => x.nivel === nivel && x.estado === 'por cobrar'); if (!b) throw new Error('No hay bono por cobrar');
    vdSh_(ss, 'BONO').appendRow(['B' + Utilities.getUuid().slice(0, 8).toUpperCase(), id, b.nivel, b.monto, b.fecha, String(banco || ''), "'" + String(cuenta).replace(/\s/g, ''), String(titular).trim(), 'pedido', new Date(), '', '']);
    return { ok: true };
  });
}

// ============================ Admin API (ops user, role admin) ============================
function vdAdminAuth_(pin) { const u = auth_(pin); if (u.rol !== 'admin') throw new Error('Solo administradores'); return u; }
function vdAdmin(pin) {
  const u = vdAdminAuth_(pin);
  const ss = ss_(); const D = vdLoad_(ss); const today = vdToday_();
  const props = PropertiesService.getScriptProperties();
  const sellers = D.sellers.list.map(s => {
    const o = { id: s.id, nombre: s.nombre, whatsapp: s.whatsapp, afiliado: s.afiliado, agent: s.agent, estado: s.estado, creado: s.creado, invitadoPor: s.invitadoPor, hotelNuevo: s.hotelNuevo, notas: s.notas };
    if (s.estado === 'activo') { const st = vdStateOf_(D, s, today); Object.assign(o, { nivel: st.nivel, saldo: st.saldo, card: st.card, ventasMes: st.ventasMes, bonos: st.bonos, ventas: st.ventas.slice(0, 15) }); }
    return o;
  });
  const sin = D.sinDueno.filter(x => x.fecha < today).sort((a, b) => a.fecha < b.fecha ? 1 : -1).slice(0, 80)
    .map(x => ({ pk: x.pk, display: x.display, fecha: x.fecha, item: x.itemName, afiliado: x.afiliado, agente: x.agente, pax: x.pax, total: x.total }));
  const bonosPend = [];
  sellers.forEach(s => (s.bonos || []).forEach(b => { if (b.estado !== 'pagado') bonosPend.push(Object.assign({ vid: s.id, nombre: s.nombre }, b, D.bonos.find(x => x.id === b.id) || {})); }));
  const emitted = sellers.reduce((a, s) => a + (s.card ? 0 : 0), 0);
  return {
    user: u.nombre, cfg: D.cfg, defaults: VD_CFG_DEFAULTS, sellers, sinDueno: sin,
    canjes: D.canjes.slice().reverse().slice(0, 100).map(c => Object.assign(c, { nombre: (D.sellers.byId[c.vid] || {}).nombre || c.vid })),
    bonos: bonosPend, catalogo: D.cat, afiliados: D.afiliados, avisos: D.avisos.slice().reverse().slice(0, 30),
    ranking: vdRanking_(D, vdMonth_(today), today).slice(0, 10), rankingAnterior: vdRanking_(D, vdAddMonths_(vdMonth_(today), -1), today).slice(0, 3),
    sync: { at: props.getProperty('VD_SYNC_AT') || '', ptr: Number(props.getProperty('VD_RAW_PTR') || 1) }, today, emitted
  };
}
function vdAdminSync(pin) { vdAdminAuth_(pin); return vdLock_(() => vdSyncTick_(ss_(), 45000)); }
function vdAprobar(pin, id, agent, afiliado) {
  const u = vdAdminAuth_(pin);
  return vdLock_(() => {
    const ss = ss_(); const sh = vdSh_(ss, 'VEND'); const S = vdSellers_(vdRows_(ss, 'VEND')); const s = S.byId[id];
    if (!s) throw new Error('No existe');
    const ag = String(agent || s.agent).trim();
    if (!vdIdFromAgent_(ag)) throw new Error('El Agent name debe terminar con el ID, ej. "' + vdAgentName_(s.nombre, s.id) + '"');
    sh.getRange(s.row, 5, 1, 6).setValues([[String(afiliado || s.afiliado), ag, 'activo', s.aprobado ? s.aprobado : new Date(), new Date(), u.nombre]]);
    if (afiliado || s.afiliado) { // hotel in the program
      const af = vdSh_(ss, 'AFIL'); const rows = vdRows_(ss, 'AFIL'); const name = String(afiliado || s.afiliado);
      const i = rows.findIndex(r => vdNorm_(r[0]) === vdNorm_(name));
      if (i < 0) af.appendRow([name, 'sí', new Date(), 'alta por ' + u.nombre]); else if (!/^s/i.test(String(rows[i][1]))) af.getRange(i + 2, 2).setValue('sí');
    }
    sh.getRange(s.row, 12).setValue('');
    return { ok: true };
  });
}
function vdSetEstado(pin, id, estado, nota) {
  const u = vdAdminAuth_(pin);
  if (['pendiente', 'activo', 'rechazado', 'baja'].indexOf(estado) < 0) throw new Error('Estado inválido');
  return vdLock_(() => { const ss = ss_(); const S = vdSellers_(vdRows_(ss, 'VEND')); const s = S.byId[id]; if (!s) throw new Error('No existe');
    const sh = vdSh_(ss, 'VEND'); sh.getRange(s.row, 7).setValue(estado); if (nota) sh.getRange(s.row, 13).setValue((s.notas ? s.notas + ' | ' : '') + nota + ' (' + u.nombre + ')'); return { ok: true }; });
}
function vdEditarVendedor(pin, id, p) {
  vdAdminAuth_(pin);
  return vdLock_(() => { const ss = ss_(); const S = vdSellers_(vdRows_(ss, 'VEND')); const s = S.byId[id]; if (!s) throw new Error('No existe');
    const sh = vdSh_(ss, 'VEND');
    if (p.nombre) sh.getRange(s.row, 2).setValue(String(p.nombre).trim());
    if (p.afiliado) sh.getRange(s.row, 5).setValue(String(p.afiliado).trim()); // changing hotel keeps level and stamps (same ID)
    if (p.agent) { if (!vdIdFromAgent_(p.agent)) throw new Error('El Agent name debe incluir el ID'); sh.getRange(s.row, 6).setValue(String(p.agent).trim()); }
    if (p.pin) { if (!/^\d{4}$/.test(p.pin)) throw new Error('PIN de 4 números'); sh.getRange(s.row, 4).setValue(vdPinHash_(p.pin, s.id)); }
    return { ok: true }; });
}
function vdAsignar(pin, bookingPk, vid) {
  const u = vdAdminAuth_(pin);
  return vdLock_(() => { const ss = ss_(); vdSh_(ss, 'ASIG').appendRow(["'" + bookingPk, vid || 'nadie', u.nombre, new Date(), '']); return { ok: true }; });
}
function vdSellos(pin, vid, sellos, tipo, concepto, fecha) {
  const u = vdAdminAuth_(pin);
  const n = Number(sellos); if (!n || isNaN(n)) throw new Error('Cantidad inválida');
  return vdLock_(() => { const ss = ss_(); vdSh_(ss, 'MOV').appendRow(['M' + Utilities.getUuid().slice(0, 8).toUpperCase(), fecha || vdToday_(), vid, tipo || 'manual', n, String(concepto || ''), u.nombre, '']); return { ok: true }; });
}
function vdRetoCumplido(pin, vids, concepto) {
  const u = vdAdminAuth_(pin); const ss = ss_(); const cfg = vdCfg_(ss);
  return vdLock_(() => { (vids || []).forEach(v => vdSh_(ss, 'MOV').appendRow(['M' + Utilities.getUuid().slice(0, 8).toUpperCase(), vdToday_(), v, 'reto', cfg.sellos_reto, String(concepto || 'Reto de la semana'), u.nombre, ''])); return { ok: true, n: (vids || []).length }; });
}
function vdCanjeEstado(pin, cid, estado, codigo, vence, nota) {
  const u = vdAdminAuth_(pin);
  if (['pendiente', 'entregado', 'usado', 'anulado'].indexOf(estado) < 0) throw new Error('Estado inválido');
  return vdLock_(() => { const ss = ss_(); const sh = vdSh_(ss, 'CANJ'); const rows = vdRows_(ss, 'CANJ'); const i = rows.findIndex(r => String(r[0]) === cid); if (i < 0) throw new Error('No existe');
    const r = rows[i];
    sh.getRange(i + 2, 7, 1, 6).setValues([[codigo || r[6], vence || r[7], estado, u.nombre, nota !== undefined ? nota : r[10], new Date()]]);
    return { ok: true }; });
}
function vdBonoEstado(pin, bid, estado, nota) {
  const u = vdAdminAuth_(pin);
  if (['pedido', 'verificado', 'pagado', 'rechazado'].indexOf(estado) < 0) throw new Error('Estado inválido');
  return vdLock_(() => { const ss = ss_(); const sh = vdSh_(ss, 'BONO'); const rows = vdRows_(ss, 'BONO'); const i = rows.findIndex(r => String(r[0]) === bid); if (i < 0) throw new Error('No existe');
    sh.getRange(i + 2, 9, 1, 4).setValues([[estado, new Date(), u.nombre, nota || rows[i][11]]]); return { ok: true }; });
}
function vdSetCfg(pin, key, value) {
  const u = vdAdminAuth_(pin); const v = vdValidateCfg_(key, value);
  return vdLock_(() => { const ss = ss_(); vdEnsure_(ss); const sh = vdSh_(ss, 'CFG'); const rows = vdRows_(ss, 'CFG'); const i = rows.findIndex(r => r[0] === key);
    if (i < 0) sh.appendRow([key, String(v), new Date(), u.nombre]); else { sh.getRange(i + 2, 2).setNumberFormat('@').setValue(String(v)); sh.getRange(i + 2, 3, 1, 2).setValues([[new Date(), u.nombre]]); }
    return { ok: true, value: v }; });
}
function vdSavePremio(pin, p) {
  vdAdminAuth_(pin);
  if (!String(p.premio || '').trim()) throw new Error('Nombre del premio');
  const b = Number(p.boletos); if (!(b >= 1)) throw new Error('Boletos ≥ 1');
  return vdLock_(() => { const ss = ss_(); const sh = vdSh_(ss, 'CAT'); const rows = vdRows_(ss, 'CAT');
    const i = p.id ? rows.findIndex(r => String(r[0]) === p.id) : -1;
    const row = [p.id || 'P' + String(rows.length + 1).padStart(2, '0') + Utilities.getUuid().slice(0, 2).toUpperCase(), String(p.premio).trim(), b, String(p.tipo || 'externo'), Number(p.vigencia) || 60, p.activo === false ? 'no' : 'sí', String(p.notas || '')];
    if (i < 0) sh.appendRow(row); else sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
    return { ok: true }; });
}
function vdSetAfiliado(pin, nombre, en) {
  vdAdminAuth_(pin);
  return vdLock_(() => { const ss = ss_(); const sh = vdSh_(ss, 'AFIL'); const rows = vdRows_(ss, 'AFIL'); const i = rows.findIndex(r => vdNorm_(r[0]) === vdNorm_(nombre));
    if (i < 0) sh.appendRow([nombre, en ? 'sí' : 'no', new Date(), '']); else sh.getRange(i + 2, 2, 1, 3).setValues([[en ? 'sí' : 'no', rows[i][2], '']]);
    return { ok: true }; });
}
function vdAviso(pin, p) {
  const u = vdAdminAuth_(pin);
  if (!String(p.texto || '').trim()) throw new Error('Escribe el aviso');
  return vdLock_(() => { const ss = ss_(); vdSh_(ss, 'AVISO').appendRow(['A' + Utilities.getUuid().slice(0, 8).toUpperCase(), new Date(), p.para || 'todos', p.tipo === 'reto' ? 'reto' : 'aviso', String(p.texto).trim(), p.desde || vdToday_(), p.hasta || vdAddDays_(vdToday_(), 7), u.nombre]); return { ok: true }; });
}

if (typeof module !== 'undefined') module.exports = { VD_CFG_DEFAULTS, VD_LEVELS, vdCfgFromRows_, vdValidateCfg_, vdStampKind_, vdCompute_, vdAttribute_, vdIdFromAgent_, vdAgentName_, vdAgentOf_, vdSaleRow_, vdPhone_, vdSlug_, vdParseRanges_, vdParseExc_, vdAddMonths_ };
