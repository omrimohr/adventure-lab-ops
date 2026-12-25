/**
 * Round 147: accounts (phone or email + password), codes by email, sessions per device and passkeys (Face ID / fingerprint).
 * Everything here is prefixed `acc`. Nothing of the PIN login changes until Script Property PIN_OFF = '1'.
 *
 * What the app sends as first argument of every API call ("pin") can be the old PIN or a session credential:
 *   S1.<sid>.<secret>.<exp>.<sig>   sid = row of tab Sesiones, secret = known only by the device (the tab keeps its SHA-256),
 *   exp.sig = short "ticket" signed with ACC_KEY. With a passkey on the device the ticket lasts ~1 h since the last use (then Face ID renews it);
 *   without one it lasts 30 days. The ticket is renewed in the answer of any call (apiResponse_ → `tk`).
 * Tabs: Cuentas (one row per user; the password is PBKDF2 over an HMAC with ACC_KEY, so the sheet or a backup alone is useless) and Sesiones (one row per device, with its passkey).
 */
const ACC_CUENTAS = 'Cuentas', ACC_CUENTAS_H = ['Usuario', 'Teléfono', 'Correo', 'Sal', 'Clave', 'Actualizada'];
const ACC_SES = 'Sesiones', ACC_SES_H = ['ID', 'Usuario', 'Secreto', 'Dispositivo', 'Creada', 'Último uso', 'Passkey ID', 'Passkey clave', 'Cerrada', 'Motivo'];
const ACC_URL = 'https://ops.adventurelab.mx';
const ACC_ORIGENES = { 'https://ops.adventurelab.mx': 'ops.adventurelab.mx' }; // origin → passkey domain
const ACC_ITER = 40000, ACC_TICKET_PK = 65 * 60000, ACC_TICKET_LIBRE = 30 * 86400000, ACC_RETO_MS = 14 * 86400000;
const ACC_COD_CORREO = 10 * 60000, ACC_COD_INVITA = 24 * 3600000, ACC_COD_TRIES = 5, ACC_CLAVE_MIN = 8;
const ACC_MAL = 'Correo o contraseña incorrectos', ACC_CERRADA = 'Sesión cerrada. Entra otra vez.', ACC_BLOQ = 'Sesión bloqueada';
const ACC_MUDANZA = 'La app cambió de dirección: ops.adventurelab.mx';

// ---------- Pure: SHA-256 / HMAC / PBKDF2 (byte arrays, no service calls) ----------
const ACC_K = (() => { const k = [], p = []; let n = 2; const fr = x => Math.floor((x - Math.floor(x)) * 4294967296) >>> 0;
  while (p.length < 64) { let ok = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { ok = false; break; } if (ok) { p.push(n); k.push(fr(Math.cbrt(n))); } n++; }
  return { K: new Uint32Array(k), H: new Uint32Array(p.slice(0, 8).map(x => fr(Math.sqrt(x)))) }; })();
const ACC_W = new Uint32Array(64);
/** one SHA-256 block: st (8 words) is updated with the 16 words w16 */
function accComp_(st, w16) {
  const W = ACC_W, K = ACC_K.K; let i;
  for (i = 0; i < 16; i++) W[i] = w16[i];
  for (; i < 64; i++) { const a = W[i - 15], b = W[i - 2]; W[i] = (((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + W[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10)) + W[i - 16]) | 0; }
  let a = st[0], b = st[1], c = st[2], d = st[3], e = st[4], f = st[5], g = st[6], h = st[7];
  for (i = 0; i < 64; i++) {
    const t1 = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  st[0] += a; st[1] += b; st[2] += c; st[3] += d; st[4] += e; st[5] += f; st[6] += g; st[7] += h;
}
/** hashes `bytes` starting from state st after `prev` bytes already hashed */
function accFin_(st, bytes, prev) {
  const n = bytes.length, tot = prev + n, L = ((n + 9 + 63) >> 6) << 6, w = new Uint32Array(16);
  for (let o = 0; o < L; o += 64) {
    for (let i = 0; i < 16; i++) { let v = 0; for (let j = 0; j < 4; j++) { const p = o + i * 4 + j; v = (v << 8) | (p < n ? bytes[p] & 255 : p === n ? 128 : 0); } w[i] = v; }
    if (o + 64 >= L) { w[14] = Math.floor(tot / 536870912); w[15] = (tot * 8) >>> 0; }
    accComp_(st, w);
  }
  return st;
}
function accWB_(st) { const o = []; for (let i = 0; i < 8; i++) o.push(st[i] >>> 24, st[i] >>> 16 & 255, st[i] >>> 8 & 255, st[i] & 255); return o; }
function accSha_(b) { return accWB_(accFin_(new Uint32Array(ACC_K.H), b, 0)); }
function accPads_(key) {
  if (key.length > 64) key = accSha_(key);
  const mk = x => { const p = []; for (let i = 0; i < 64; i++) p.push((key[i] || 0) ^ x); const st = new Uint32Array(ACC_K.H), w = new Uint32Array(16); for (let i = 0; i < 16; i++) w[i] = (p[i * 4] << 24) | (p[i * 4 + 1] << 16) | (p[i * 4 + 2] << 8) | p[i * 4 + 3]; accComp_(st, w); return st; };
  return { i: mk(0x36), o: mk(0x5c) };
}
function accHmacP_(P, msg) { return accWB_(accFin_(new Uint32Array(P.o), accWB_(accFin_(new Uint32Array(P.i), msg, 64)), 64)); }
function accHmac_(key, msg) { return accHmacP_(accPads_(key), msg); }
/** PBKDF2-HMAC-SHA256, 32 bytes */
function accPbkdf2_(pass, salt, iter) {
  const P = accPads_(pass), u = new Uint32Array(16), out = new Uint32Array(8), s1 = new Uint32Array(8);
  const first = accHmacP_(P, salt.concat([0, 0, 0, 1]));
  for (let i = 0; i < 8; i++) out[i] = u[i] = (first[i * 4] << 24) | (first[i * 4 + 1] << 16) | (first[i * 4 + 2] << 8) | first[i * 4 + 3];
  u[8] = 0x80000000; u[15] = 768;                       // 64-byte pad + 32 bytes = 96 bytes = 768 bits
  for (let k = 1; k < iter; k++) {
    s1.set(P.i); accComp_(s1, u); for (let i = 0; i < 8; i++) u[i] = s1[i];
    s1.set(P.o); accComp_(s1, u); for (let i = 0; i < 8; i++) { u[i] = s1[i]; out[i] ^= s1[i]; }
  }
  return accWB_(out);
}
function accUtf_(s) { const t = unescape(encodeURIComponent(String(s))), o = []; for (let i = 0; i < t.length; i++) o.push(t.charCodeAt(i)); return o; }
function accHex_(b) { return b.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join(''); }
function accB64_(b) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'; let o = ''; for (let i = 0; i < b.length; i += 3) { const n = (b[i] & 255) << 16 | (b[i + 1] & 255) << 8 | (b[i + 2] & 255); o += A[n >> 18] + A[n >> 12 & 63] + (i + 1 < b.length ? A[n >> 6 & 63] : '') + (i + 2 < b.length ? A[n & 63] : ''); } return o; }
function accUnB64_(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', o = []; let v = 0, n = 0; s = String(s || '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); for (let i = 0; i < s.length; i++) { const k = A.indexOf(s[i]); if (k < 0) throw new Error('Dato inválido'); v = (v << 6 | k) & 0xffffff; n += 6; if (n >= 8) { n -= 8; o.push(v >> n & 255); } } return o; }
/** constant-time comparison */
function accIgual_(a, b) { a = String(a); b = String(b); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

// ---------- Pure: ECDSA P-256 verification (passkeys) ----------
const ACC_EC = (() => { const h = s => BigInt('0x' + s); return { p: h('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff'), n: h('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  b: h('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'), gx: h('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), gy: h('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5') }; })();
function accInv_(a, m) { let x = ((a % m) + m) % m, y = m, u = BigInt(1), v = BigInt(0); const Z = BigInt(0); while (x > Z) { const q = y / x; [y, x] = [x, y - q * x]; [v, u] = [u, v - q * u]; } return ((v % m) + m) % m; }
function accDbl_(P) { const p = ACC_EC.p, M = x => { const r = x % p; return r < BigInt(0) ? r + p : r; }, B = BigInt; if (!P || P[1] === B(0)) return null; const [X, Y, Z] = P, d = M(Z * Z), g = M(Y * Y), be = M(X * g), al = M(B(3) * (X - d) * (X + d)), x3 = M(al * al - B(8) * be); return [x3, M(al * (B(4) * be - x3) - B(8) * g * g), M((Y + Z) * (Y + Z) - g - d)]; }
function accAdd_(P, Q) { if (!P) return Q; if (!Q) return P; const p = ACC_EC.p, B = BigInt, M = x => { const r = x % p; return r < B(0) ? r + p : r; }; const [x1, y1, z1] = P, [x2, y2, z2] = Q, a = M(z1 * z1), b = M(z2 * z2), u1 = M(x1 * b), u2 = M(x2 * a), s1 = M(y1 * z2 * b), s2 = M(y2 * z1 * a), h = M(u2 - u1), r = M(s2 - s1);
  if (h === B(0)) return r === B(0) ? accDbl_(P) : null; const h2 = M(h * h), h3 = M(h * h2), v = M(u1 * h2), x3 = M(r * r - h3 - B(2) * v); return [x3, M(r * (v - x3) - s1 * h3), M(h * z1 * z2)]; }
function accBig_(b) { return BigInt('0x' + (accHex_(b) || '0')); }
function accEnCurva_(x, y) { const p = ACC_EC.p; return x < p && y < p && ((y * y - (x * x * x - BigInt(3) * x + ACC_EC.b)) % p) === BigInt(0); }
/** msg = signed bytes, der = ASN.1 signature, pub = {x, y} base64url. */
function accEcdsa_(msg, der, pub) {
  let i = 0; const Z = BigInt(0), n = ACC_EC.n, B = BigInt;
  const int = () => { if (der[i++] !== 2) throw new Error('Firma inválida'); const l = der[i++]; if (l > 33 || i + l > der.length) throw new Error('Firma inválida'); const v = der.slice(i, i + l); i += l; return accBig_(v); };
  if (der[i++] !== 48) return false; if (der[i++] !== der.length - 2) return false;
  const r = int(), s = int(); if (i !== der.length || r <= Z || r >= n || s <= Z || s >= n) return false;
  const x = accBig_(accUnB64_(pub.x)), y = accBig_(accUnB64_(pub.y)); if (!accEnCurva_(x, y)) return false;
  const w = accInv_(s, n), u1 = accBig_(accSha_(msg)) * w % n, u2 = r * w % n, G = [ACC_EC.gx, ACC_EC.gy, B(1)], Q = [x, y, B(1)], GQ = accAdd_(G, Q);
  let R = null; const a = u1.toString(2).padStart(256, '0'), b = u2.toString(2).padStart(256, '0');
  for (let k = 0; k < 256; k++) { R = accDbl_(R); const t = a[k] === '1' ? (b[k] === '1' ? GQ : G) : b[k] === '1' ? Q : null; if (t) R = accAdd_(R, t); }
  if (!R || R[2] === Z) return false; const zi = accInv_(R[2], ACC_EC.p); return (R[0] * zi % ACC_EC.p * zi % ACC_EC.p) % n === r;
}
/** authenticatorData bytes → {rp (hex), up, uv, cred?: {id, x, y}} */
function accAuthData_(d) {
  if (d.length < 37) throw new Error('Respuesta de Face ID inválida');
  const o = { rp: accHex_(d.slice(0, 32)), up: !!(d[32] & 1), uv: !!(d[32] & 4) };
  if (d[32] & 64) {
    const l = d[53] << 8 | d[54], id = d.slice(55, 55 + l), k = d.slice(55 + l);
    // COSE key in its canonical (CTAP2) form: {1:2, 3:-7, -1:1, -2:x, -3:y}
    if (accHex_(k.slice(0, 10)) !== 'a5010203262001215820' || accHex_(k.slice(42, 45)) !== '225820' || k.length < 77) throw new Error('Este teléfono usa un tipo de llave que la app no acepta');
    o.cred = { id: accB64_(id), x: accB64_(k.slice(10, 42)), y: accB64_(k.slice(45, 77)) };
  }
  return o;
}
/** attestationObject (CBOR) → authenticatorData bytes: finds the "authData" entry */
function accAtt_(b) {
  const key = [0x68].concat(accUtf_('authData'));
  for (let i = 0; i + key.length + 3 < b.length; i++) if (key.every((v, j) => b[i + j] === v)) { const p = i + key.length; const l = b[p] === 0x58 ? b[p + 1] : b[p] === 0x59 ? b[p + 1] << 8 | b[p + 2] : -1, s = p + (b[p] === 0x58 ? 2 : 3); if (l >= 37 && s + l <= b.length) return b.slice(s, s + l); }
  throw new Error('Respuesta de Face ID inválida');
}
/** clientDataJSON checks → the passkey domain of its origin */
function accCliente_(bytes, tipo, reto) {
  let c; try { c = JSON.parse(decodeURIComponent(escape(String.fromCharCode.apply(null, bytes)))); } catch (e) { throw new Error('Respuesta de Face ID inválida'); }
  if (c.type !== tipo || !accIgual_(c.challenge, reto) || c.crossOrigin === true) throw new Error('Respuesta de Face ID inválida');
  const rp = ACC_ORIGENES[c.origin]; if (!rp) throw new Error('Dirección no permitida');
  return rp;
}

// ---------- Pure: identities, codes, waits ----------
/** '983 123 4567', '+52 1 983…', '529831234567' → '529831234567'; other countries need their code; '' = invalid */
function accTel_(s) { let d = String(s === null || s === undefined ? '' : s).replace(/\D/g, '').replace(/^00/, ''); if (d.length === 10) d = '52' + d; if (/^521\d{10}$/.test(d)) d = '52' + d.slice(3); return d.length >= 11 && d.length <= 15 ? d : ''; }
function accCorreo_(s) { const c = String(s === null || s === undefined ? '' : s).trim().toLowerCase(); return /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[a-z]{2,}$/.test(c) && c.length <= 120 ? c : ''; }
function accNom_(s) { return String(s === null || s === undefined ? '' : s).trim().toLowerCase(); }
function accCel_(v) { return String(v === null || v === undefined ? '' : v).replace(/^'/, '').trim(); }
/** minutes to wait after n wrong passwords in a row (only that account) */
function accEspera_(n) { return n < 5 ? 0 : [1, 2, 5, 15][Math.min(n - 5, 3)]; }
function accClaveOk_(c) { c = String(c === null || c === undefined ? '' : c); if (c.length < ACC_CLAVE_MIN) return 'La contraseña debe tener al menos ' + ACC_CLAVE_MIN + ' caracteres'; if (c.length > 100) return 'La contraseña es muy larga'; if (/^(.)\1+$/.test(c) || /^(12345678|123456789|1234567890|password|contraseña|adventurelab)$/i.test(c)) return 'Esa contraseña es muy fácil de adivinar'; return ''; }
function accDisp_(s) { s = String(s || ''); return ['iPhone', 'iPad', 'Android', 'Computadora'].indexOf(s) >= 0 ? s : 'Dispositivo'; }
function accEs_(cred) { return typeof cred === 'string' && cred.slice(0, 3) === 'S1.'; }
function accPartes_(cred) { const m = /^S1\.([A-Za-z0-9]{8,40})\.([A-Za-z0-9]{32,80})(?:\.(\d{10,15})\.([a-f0-9]{64}))?$/.exec(String(cred || '')); return m ? { sid: m[1], sec: m[2], exp: Number(m[3] || 0), sig: m[4] || '' } : null; }

// ---------- Storage ----------
function accProps_() { return PropertiesService.getScriptProperties(); }
let ACC_KEY_ = null;
/** secret of this project: signs tickets and protects the passwords. Created once; never leaves Script Properties. */
function accKey_() {
  if (ACC_KEY_) return ACC_KEY_;
  let k = accProps_().getProperty('ACC_KEY');
  if (!k) { k = accAzar_() + accAzar_(); accProps_().setProperty('ACC_KEY', k); k = accProps_().getProperty('ACC_KEY'); }
  ACC_KEY_ = accUtf_(k); return ACC_KEY_;
}
function accAzar_() { return Utilities.getUuid().replace(/-/g, ''); }
/** 6 random digits (from two random UUIDs, not Math.random) */
function accSeis_() { const h = accSha_(accUtf_(accAzar_() + accAzar_())); return String(((h[0] << 24 >>> 0) * 65536 + (h[1] << 16 | h[2] << 8 | h[3])) % 1000000).padStart(6, '0'); }
function accFirma_(txt) { return accHex_(accHmac_(accKey_(), accUtf_(txt))); }
function accHashClave_(clave, sal) { return 'p1$' + ACC_ITER + '$' + accHex_(accPbkdf2_(accHmac_(accKey_(), accUtf_(String(clave).normalize('NFC'))), accUtf_(sal), ACC_ITER)); }
function accFilas_(ss) { return readTab_(ss, ACC_CUENTAS, ACC_CUENTAS_H).map((r, i) => ({ fila: i + 2, usuario: accCel_(r[0]), tel: accCel_(r[1]), correo: accCel_(r[2]), sal: accCel_(r[3]), clave: accCel_(r[4]) })).filter(c => c.usuario); }
function accActivo_(ss, nombre) { const r = usersRows_(ss, false).find(x => accNom_(x[0]) === accNom_(nombre) && notNo_(x[3])); return r ? { nombre: String(r[0]).trim(), rol: rolEfectivo_(r[2], r[4]), puesto: puestoNorm_(r[4]), reporta: String(r[5] === undefined || r[5] === null ? '' : r[5]).trim() } : null; }
/** account by phone or email, only for an active user */
function accBuscar_(ss, id) {
  const co = accCorreo_(id), t = co ? '' : accTel_(id); if (!co && !t) return null;
  const c = accFilas_(ss).find(x => co ? x.correo === co : x.tel === t); if (!c) return null;
  const u = accActivo_(ss, c.usuario); return u ? Object.assign(c, { u: u }) : null;
}
function accSesFila_(r, fila) { return { fila: fila, sid: accCel_(r[0]), usuario: accCel_(r[1]), h: accCel_(r[2]), disp: accCel_(r[3]), creada: r[4] instanceof Date ? r[4].getTime() : 0, uso: r[5] instanceof Date ? r[5].getTime() : 0, pk: accCel_(r[6]).slice(1), pub: accCel_(r[7]).slice(1), cerrada: accCel_(r[8]) !== '' }; }
function accSesTodas_(ss) { return readTab_(ss, ACC_SES, ACC_SES_H).map((r, i) => accSesFila_(r, i + 2)).filter(s => s.sid); }
function accSesCache_(s) { try { CacheService.getScriptCache().put('ses:' + s.sid, JSON.stringify(s), 21600); } catch (e) {} }
function accSesOlvida_(sid) { try { CacheService.getScriptCache().remove('ses:' + sid); } catch (e) { try { CacheService.getScriptCache().put('ses:' + sid, '{}', 1); } catch (e2) {} } }
function accSes_(ss, sid) {
  try { const c = JSON.parse(CacheService.getScriptCache().get('ses:' + sid) || 'null'); if (c && c.sid === sid) return c; } catch (e) {}
  const s = accSesTodas_(ss).find(x => x.sid === sid) || null; if (s) accSesCache_(s); return s;
}
/** credential → {s, u, p}; throws ACC_CERRADA (unknown, closed, inactive user) or ACC_BLOQ (ticket expired, unless `bloqueada`) */
function accSesion_(ss, cred, bloqueada) {
  const p = accPartes_(cred), s = p && accSes_(ss, p.sid);
  if (!s || s.cerrada || !accIgual_(s.h, 'h' + accHex_(accSha_(accUtf_(p.sec))))) throw new Error(ACC_CERRADA);
  const u = accActivo_(ss, s.usuario); if (!u) throw new Error(ACC_CERRADA);
  if (!bloqueada && !(p.exp > Date.now() && accIgual_(p.sig, accFirma_('t|' + p.sid + '|' + p.exp)))) throw new Error(ACC_BLOQ);
  return { s: s, u: u, p: p };
}
function accTicket_(s) { const e = Date.now() + (s.pk ? ACC_TICKET_PK : ACC_TICKET_LIBRE); return e + '.' + accFirma_('t|' + s.sid + '|' + e); }
function accReto_(sid) { const n = accAzar_() + '.' + (Date.now() + ACC_RETO_MS); return accB64_(accUtf_(n + '.' + accFirma_('r|' + sid + '|' + n).slice(0, 32))); }
function accRetoOk_(sid, reto) { let t = ''; try { t = String.fromCharCode.apply(null, accUnB64_(reto)); } catch (e) { return false; } const m = /^([a-f0-9]{32}\.(\d{13}))\.([a-f0-9]{32})$/.exec(t); return !!m && Number(m[2]) > Date.now() && accIgual_(m[3], accFirma_('r|' + sid + '|' + m[1]).slice(0, 32)); }
/** used by apiResponse_: a new ticket when the current one is valid but older than 5 minutes ('' otherwise). Never throws. */
function accRenovar_(cred) {
  try {
    const p = accEs_(cred) ? accPartes_(cred) : null; if (!p || !(p.exp > Date.now()) || !accIgual_(p.sig, accFirma_('t|' + p.sid + '|' + p.exp))) return '';
    const s = accSes_(ss_(), p.sid); if (!s || s.cerrada) return '';
    return p.exp - Date.now() < (s.pk ? ACC_TICKET_PK : ACC_TICKET_LIBRE) - 300000 ? accTicket_(s) : '';
  } catch (e) { return ''; }
}
/** used by findUserCached_: the user of a session credential */
function accUsuario_(ss, cred) { return accSesion_(ss, cred).u; }
function accPinOff_() { try { return accProps_().getProperty('PIN_OFF') === '1'; } catch (e) { return false; } }

// ---------- Waits per account (never for the team) ----------
function accFallos_(usuario) { try { return JSON.parse(CacheService.getScriptCache().get('accf:' + accNom_(usuario)) || 'null') || { n: 0, h: 0 }; } catch (e) { return { n: 0, h: 0 }; } }
function accFrena_(usuario) { const f = accFallos_(usuario), m = Math.ceil((f.h - Date.now()) / 60000); if (m > 0) throw new Error('Demasiados intentos en esta cuenta. Espera ' + m + ' min o usa «Olvidé mi contraseña».'); }
function accFalla_(usuario) { const f = accFallos_(usuario); f.n++; f.h = Date.now() + accEspera_(f.n) * 60000; try { CacheService.getScriptCache().put('accf:' + accNom_(usuario), JSON.stringify(f), 3600); } catch (e) {} }
function accLimpia_(usuario) { try { CacheService.getScriptCache().remove('accf:' + accNom_(usuario)); } catch (e) {} }

// ---------- Sessions ----------
function accNuevaSesion_(ss, u, disp) {
  const s = { sid: 's' + accAzar_().slice(0, 20), usuario: u.nombre, disp: accDisp_(disp), pk: '', pub: '', cerrada: false }, sec = accAzar_() + accAzar_(), ya = new Date();
  s.h = 'h' + accHex_(accSha_(accUtf_(sec))); s.creada = s.uso = ya.getTime();
  sheet_(ss, ACC_SES, ACC_SES_H).appendRow([s.sid, s.usuario, s.h, s.disp, ya, ya, '', '', '', '']); SpreadsheetApp.flush();
  s.fila = 0; accLimpia_(u.nombre);
  return accRespuesta_(ss, s, u, 'S1.' + s.sid + '.' + sec);
}
function accRespuesta_(ss, s, u, tok) {
  return { ok: true, tok: tok, tk: accTicket_(s), reto: accReto_(s.sid), pk: s.pk || '', nombre: u.nombre, rol: u.rol, puesto: u.puesto || '', perms: loadPerms_(ss), cfgAv: isCfgOwner_(u) };
}
function accCierra_(ss, sids, motivo) {
  const sh = sheet_(ss, ACC_SES, ACC_SES_H); let n = 0;
  accSesTodas_(ss).forEach(s => { if (sids(s) && !s.cerrada) { sh.getRange(s.fila, 9, 1, 2).setValues([[new Date(), motivo]]); accSesOlvida_(s.sid); n++; } });
  if (n) SpreadsheetApp.flush(); return n;
}
function accGuardaClave_(ss, c, clave) {
  const sal = accAzar_(), sh = sheet_(ss, ACC_CUENTAS, ACC_CUENTAS_H);
  sh.getRange(c.fila, 4, 1, 3).setValues([['s' + sal, accHashClave_(clave, 's' + sal), new Date()]]); SpreadsheetApp.flush();
}

// ---------- API without session ----------
function accEntrar(p) {
  p = p || {}; const ss = ss_(), c = accBuscar_(ss, p.id), clave = String(p.clave === undefined || p.clave === null ? '' : p.clave).slice(0, 200);
  if (!c || !c.clave) { accHashClave_(clave, 'sx'); throw new Error(ACC_MAL); }        // same work and same answer as a wrong password
  accFrena_(c.usuario);
  if (!accIgual_(accHashClave_(clave, c.sal), c.clave)) { accFalla_(c.usuario); throw new Error(ACC_MAL); }
  return accNuevaSesion_(ss, c.u, p.disp);
}
function accCodKey_(u) { return 'ACC_COD:' + accNom_(u); }
function accCodPon_(usuario, tipo, ms) { const cod = accSeis_(); accProps_().setProperty(accCodKey_(usuario), JSON.stringify({ h: accFirma_('c|' + accNom_(usuario) + '|' + cod), e: Date.now() + ms, n: 0, t: tipo })); return cod; }
// ---------- Mail (round 148): Mailgun when its key is saved, Google otherwise or when Mailgun fails ----------
const ACC_MG_URL = 'https://api.mailgun.net/v3/adventurelab.mx/messages', ACC_MG_DE = 'Adventure Lab <acceso@adventurelab.mx>'; // US region (MX mxa.mailgun.org)
/** one mail through Mailgun; throws a short text that never contains the key */
function accMg_(key, para, asunto, texto) {
  let r; try { r = UrlFetchApp.fetch(ACC_MG_URL, { method: 'post', muteHttpExceptions: true, headers: { Authorization: 'Basic ' + Utilities.base64Encode('api:' + key) },
    payload: { from: ACC_MG_DE, to: para, subject: asunto, text: texto, 'o:tracking': 'no', 'o:tag': 'acceso' } }); }
  catch (e) { throw new Error('no se pudo conectar'); }
  const n = r.getResponseCode(); if (n < 200 || n > 299) throw new Error(n === 401 || n === 403 ? 'clave no aceptada (' + n + ')' : 'error ' + n);
}
function accMail_(para, asunto, texto) {
  const key = accProps_().getProperty('MAILGUN_KEY');
  if (key) { try { accMg_(key, para, asunto, texto); return 'mailgun'; } catch (e) { try { logError_(ss_(), 'Mailgun', 'No salió por Mailgun: ' + e.message + '. Se mandó por Google.'); } catch (e2) {} } }
  MailApp.sendEmail({ to: para, name: 'Adventure Lab', subject: asunto, body: texto }); return 'google';
}
/** owner + configuration code. The key is saved only after Mailgun accepted a test mail to the owner; it is never returned nor logged. '' = remove. */
function mgEstado(cred, token) { cfgTokenOk_(cred, token); return { ok: true, key: !!accProps_().getProperty('MAILGUN_KEY') }; }
function mgGuardar(cred, token, clave) {
  const u = cfgTokenOk_(cred, token), ss = ss_(), key = String(clave || '').trim(), log = (a, d) => { try { cfgLog_(ss, u, 'mailgun', 'Mailgun', 'Correo de los códigos', 'clave', a, d); } catch (e) {} };
  if (!key) { accProps_().deleteProperty('MAILGUN_KEY'); log('guardada', 'quitada'); return { ok: true, key: false }; }
  if (key.length < 20 || !/^[\x21-\x7e]+$/.test(key)) throw new Error('Esa no parece una clave de Mailgun');
  const c = accFilas_(ss).find(f => accNom_(f.usuario) === accNom_(u.nombre)); if (!c || !c.correo) throw new Error('Primero guarda tu correo en Usuarios');
  try { accMg_(key, c.correo, 'Prueba de Adventure Lab Ops', 'Este correo salió por Mailgun. Desde ahora los códigos para entrar a la app llegan así.\n\n' + ACC_URL); }
  catch (e) { throw new Error('Mailgun: ' + e.message); }
  accProps_().setProperty('MAILGUN_KEY', key); log('', 'guardada');
  return { ok: true, key: true, correo: c.correo };
}
/** Forgot my password / first time: a code by email. The answer never says whether the account exists. */
function accPedirCodigo(p) {
  const ss = ss_(), c = accBuscar_(ss, (p || {}).id), R = { ok: true };
  if (!c || !c.correo) return R;
  const ck = CacheService.getScriptCache(), k = 'accm:' + accNom_(c.usuario), n = Number(ck.get(k) || 0), T = 'accm|' + today_(), tot = Number(ck.get(T) || 0);
  if (n >= 3 || tot >= 60) return R;                                                    // 3 mails per account every 15 min, 60 a day in total (Google allows 100)
  ck.put(k, String(n + 1), 900); ck.put(T, String(tot + 1), 21600);
  const cod = accCodPon_(c.usuario, 'correo', ACC_COD_CORREO);
  accMail_(c.correo, cod + ' es tu código de Adventure Lab Ops',
     'Hola, ' + c.usuario + ':\n\nTu código para entrar a Adventure Lab Ops es ' + cod + '. Vence en 10 minutos.\n\nSi no lo pediste, ignora este correo. Nadie del equipo te va a pedir este código.\n\n' + ACC_URL);
  return R;
}
/** right code → a pass to choose the password (10 min, dies when the password changes) */
function accVerCodigo(p) {
  p = p || {}; const ss = ss_(), c = accBuscar_(ss, p.id), MAL = 'Código incorrecto o vencido'; if (!c) throw new Error(MAL);
  const k = accCodKey_(c.usuario); let o = null; try { o = JSON.parse(accProps_().getProperty(k) || 'null'); } catch (e) {}
  if (!o || o.e < Date.now() || o.n >= ACC_COD_TRIES) throw new Error(o && o.n >= ACC_COD_TRIES ? 'Demasiados intentos con este código. Pide uno nuevo.' : MAL);
  if (!accIgual_(o.h, accFirma_('c|' + accNom_(c.usuario) + '|' + String(p.codigo || '').replace(/\D/g, '')))) { o.n++; accProps_().setProperty(k, JSON.stringify(o)); throw new Error(MAL); }
  accProps_().deleteProperty(k); const e = Date.now() + 600000;
  return { ok: true, nombre: c.usuario, paso: e + '.' + accFirma_('p|' + accNom_(c.usuario) + '|' + c.clave + '|' + e) };
}
function accNuevaClave(p) {
  p = p || {}; const ss = ss_(), c = accBuscar_(ss, p.id), m = /^(\d{13})\.([a-f0-9]{64})$/.exec(String(p.paso || ''));
  if (!c || !m || Number(m[1]) < Date.now() || !accIgual_(m[2], accFirma_('p|' + accNom_(c.usuario) + '|' + c.clave + '|' + m[1]))) throw new Error('El código venció. Pide uno nuevo.');
  const mal = accClaveOk_(p.clave); if (mal) throw new Error(mal);
  accGuardaClave_(ss, c, p.clave); accCierra_(ss, s => accNom_(s.usuario) === accNom_(c.usuario), 'Contraseña nueva');
  return accNuevaSesion_(ss, c.u, p.disp);
}

// ---------- API with session ----------
function accReto(cred) { const x = accSesion_(ss_(), cred, true); return { ok: true, reto: accReto_(x.s.sid), pk: x.s.pk }; }
function accUso_(ss, s) { try { const f = accSesTodas_(ss).find(x => x.sid === s.sid); if (f) sheet_(ss, ACC_SES, ACC_SES_H).getRange(f.fila, 6).setValue(new Date()); } catch (e) {} }
/** turns on Face ID / fingerprint on this device. r = {cd, att} (base64url) */
function accPkCrear(cred, r) {
  const ss = ss_(), x = accSesion_(ss, cred), cd = accUnB64_((r || {}).cd), reto = String((r || {}).reto || '');
  if (!accRetoOk_(x.s.sid, reto)) throw new Error('Tardó demasiado. Intenta otra vez.');
  const rp = accCliente_(cd, 'webauthn.create', reto), a = accAuthData_(accAtt_(accUnB64_((r || {}).att)));
  if (a.rp !== accHex_(accSha_(accUtf_(rp))) || !a.up || !a.uv || !a.cred || !accEnCurva_(accBig_(accUnB64_(a.cred.x)), accBig_(accUnB64_(a.cred.y)))) throw new Error('Respuesta de Face ID inválida');
  const f = accSesTodas_(ss).find(s => s.sid === x.s.sid); if (!f) throw new Error(ACC_CERRADA);
  f.pk = a.cred.id; f.pub = a.cred.x + ' ' + a.cred.y;
  sheet_(ss, ACC_SES, ACC_SES_H).getRange(f.fila, 7, 1, 2).setValues([['k' + f.pk, 'k' + f.pub]]); SpreadsheetApp.flush(); accSesOlvida_(f.sid);
  return { ok: true, pk: f.pk, tk: accTicket_(f), reto: accReto_(f.sid) };
}
/** Face ID answered: renews the ticket. r = {cd, ad, sig, reto} */
function accPkAbrir(cred, r) {
  const ss = ss_(), x = accSesion_(ss, cred, true), s = x.s, reto = String((r || {}).reto || ''); r = r || {};
  if (!s.pk || !accRetoOk_(s.sid, reto)) throw new Error('Tardó demasiado. Intenta otra vez.');
  const cd = accUnB64_(r.cd), ad = accUnB64_(r.ad), rp = accCliente_(cd, 'webauthn.get', reto), a = accAuthData_(ad), k = s.pub.split(' ');
  if (a.rp !== accHex_(accSha_(accUtf_(rp))) || !a.up || !a.uv || !accEcdsa_(ad.concat(accSha_(cd)), accUnB64_(r.sig), { x: k[0], y: k[1] })) throw new Error('Face ID no coincide. Usa tu contraseña.');
  accUso_(ss, s); return { ok: true, tk: accTicket_(s), reto: accReto_(s.sid) };
}
function accAbrirClave(cred, clave) {
  const ss = ss_(), x = accSesion_(ss, cred, true), c = accFilas_(ss).find(f => accNom_(f.usuario) === accNom_(x.u.nombre)); accFrena_(x.u.nombre);
  if (!c || !c.clave || !accIgual_(accHashClave_(String(clave || '').slice(0, 200), c.sal), c.clave)) { accFalla_(x.u.nombre); throw new Error('Contraseña incorrecta'); }
  accLimpia_(x.u.nombre); accUso_(ss, x.s); return { ok: true, tk: accTicket_(x.s), reto: accReto_(x.s.sid) };
}
function accCambiarClave(cred, actual, nueva) {
  accAbrirClave(cred, actual); const ss = ss_(), x = accSesion_(ss, cred), mal = accClaveOk_(nueva); if (mal) throw new Error(mal);
  accGuardaClave_(ss, accFilas_(ss).find(f => accNom_(f.usuario) === accNom_(x.u.nombre)), nueva);
  accCierra_(ss, s => accNom_(s.usuario) === accNom_(x.u.nombre) && s.sid !== x.s.sid, 'Contraseña cambiada'); return { ok: true };
}
function accSalir(cred) { const ss = ss_(), x = accSesion_(ss, cred, true); accCierra_(ss, s => s.sid === x.s.sid, 'Cerró sesión'); return { ok: true }; }
function accQuien_(cred, nombre) { const u = auth_(cred); if (nombre && accNom_(nombre) !== accNom_(u.nombre) && u.rol !== 'admin') throw new Error('No disponible para tu usuario'); return { u: u, n: nombre || u.nombre }; }
/** account + connected devices of one person (yourself, or anyone for an admin) */
function accDe(cred, nombre) {
  const q = accQuien_(cred, nombre), ss = ss_(), c = accFilas_(ss).find(f => accNom_(f.usuario) === accNom_(q.n)) || {}, yo = accEs_(cred) ? accPartes_(cred).sid : '';
  return { ok: true, nombre: q.n, tel: c.tel || '', correo: c.correo || '', clave: !!c.clave, disp: accSesTodas_(ss).filter(s => !s.cerrada && accNom_(s.usuario) === accNom_(q.n)).sort((a, b) => b.uso - a.uso).map(s => ({ sid: s.sid, d: s.disp, creada: s.creada, uso: s.uso, pk: !!s.pk, yo: s.sid === yo })) };
}
function accCerrar(cred, sid) {
  const ss = ss_(), s = accSesTodas_(ss).find(x => x.sid === String(sid)); if (!s) throw new Error('No encontré ese dispositivo');
  const q = accQuien_(cred, s.usuario); accCierra_(ss, x => x.sid === s.sid, 'Desconectado por ' + q.u.nombre); return accDe(cred, s.usuario);
}
/** admin: phone and email of a person */
function accGuardar(cred, p) {
  adminOnly_(cred); p = p || {}; const ss = ss_(), u = accActivo_(ss, p.nombre) || (usersFromRows_(usersRows_(ss, true)).find(x => accNom_(x.nombre) === accNom_(p.nombre))); if (!u) throw new Error('No encontré al usuario');
  const tel = accTel_(p.tel), co = accCorreo_(p.correo), fs = accFilas_(ss), c = fs.find(f => accNom_(f.usuario) === accNom_(u.nombre));
  if (String(p.tel || '').trim() && !tel) throw new Error('Revisa el teléfono: 10 dígitos, o con la clave del país');
  if (String(p.correo || '').trim() && !co) throw new Error('Revisa el correo');
  const otro = fs.find(f => f !== c && ((tel && f.tel === tel) || (co && f.correo === co))); if (otro) throw new Error('Ese teléfono o correo ya es de ' + otro.usuario);
  const sh = sheet_(ss, ACC_CUENTAS, ACC_CUENTAS_H), v = [tel ? "'" + tel : '', co];
  if (c) sh.getRange(c.fila, 2, 1, 2).setValues([v]); else if (tel || co) sh.appendRow([u.nombre, v[0], v[1], '', '', new Date()]);
  SpreadsheetApp.flush(); return accDe(cred, u.nombre);
}
/** admin: a code for one person, to send by WhatsApp from the admin's own phone (24 h, one use) */
function accInvitar(cred, nombre) {
  adminOnly_(cred); const ss = ss_(), c = accFilas_(ss).find(f => accNom_(f.usuario) === accNom_(nombre)); if (!c || !accActivo_(ss, c.usuario)) throw new Error('Primero guarda su teléfono o correo');
  const cod = accCodPon_(c.usuario, 'invita', ACC_COD_INVITA), id = c.tel || c.correo;
  return { ok: true, codigo: cod, tel: c.tel, txt: 'Hola, ' + c.usuario + '. Tu código para entrar a Adventure Lab Ops es ' + cod + '. Sirve una vez y vence en 24 horas.\n\nÁbrelo aquí: ' + ACC_URL + '/?alta=' + encodeURIComponent(id) };
}
/** owner: turns the old PIN off / on. Refused while someone active has no password yet, or from a PIN session. */
function accPin(cred, off) {
  const u = cfgOwner_(cred), ss = ss_(), fs = accFilas_(ss), faltan = usersFromRows_(usersRows_(ss, true)).filter(x => x.activo && !fs.some(f => accNom_(f.usuario) === accNom_(x.nombre) && f.clave)).map(x => x.nombre);
  if (off === true) { if (!accEs_(cred)) throw new Error('Entra primero con tu cuenta en ops.adventurelab.mx'); if (faltan.length) throw new Error('Falta que creen su contraseña: ' + faltan.join(', ')); accProps_().setProperty('PIN_OFF', '1'); }
  if (off === false) accProps_().deleteProperty('PIN_OFF');
  return { ok: true, off: accPinOff_(), faltan: faltan };
}
/** for the users list: {name: 'lista' (has a password) | 'datos' (phone / email saved)} */
function accCtas_(ss, users) { const o = {}, fs = accFilas_(ss); users.forEach(u => { const c = fs.find(f => accNom_(f.usuario) === accNom_(u.nombre)); if (c) o[u.nombre] = c.clave ? 'lista' : c.tel || c.correo ? 'datos' : ''; }); return o; }
/** run once from the editor so Google asks for the permission to send mail */
function autorizarCorreo() { return MailApp.getRemainingDailyQuota(); }

if (typeof module !== 'undefined') module.exports = { accSha_, accHmac_, accPbkdf2_, accUtf_, accHex_, accB64_, accUnB64_, accIgual_, accEcdsa_, accAuthData_, accAtt_, accCliente_, accTel_, accCorreo_, accEspera_, accClaveOk_, accEs_, accPartes_, accSeis_, accReto_, accRetoOk_, accRenovar_,
  accEntrar, accPedirCodigo, accVerCodigo, accNuevaClave, accReto, accPkCrear, accPkAbrir, accAbrirClave, accCambiarClave, accSalir, accDe, accCerrar, accGuardar, accInvitar, accPin, mgEstado, mgGuardar, ACC_BLOQ, ACC_CERRADA, ACC_MAL, ACC_MUDANZA };
