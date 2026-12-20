// Round 108: Incidencias filter (persona / barco / por cobrar), crew from FareHarbor, reader config from the app.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({incLista, incFiltroOps, incFiltroTxt, incCobra})', {});
const J = x => JSON.parse(JSON.stringify(x));
const INC = [
  { id: 'a', fecha: '2026-12-18', creada: '2026-12-18 09:00', personas: ['Jesús'], barcos: ['Huracán'], costo: 500, cobrar: 'Jesús' },
  { id: 'b', fecha: '2026-12-17', creada: '2026-12-17 10:00', personas: [], barcos: ['La Flaca'], costo: null, cobrar: '' },
  { id: 'c', fecha: '2026-12-19', creada: '2026-12-19 08:00', personas: ['Pedro Chan'], barcos: ['Huracán', 'Barracuda'], costo: 300, cobrar: '' },
  { id: 'd', fecha: '2026-11-30', personas: ['Jesús'], barcos: [], costo: 100, cobrar: 'Jesús' }];
test('round108: incLista filters by persona, barco and por cobrar (and old string calls still work)', () => {
  assert.deepStrictEqual(U.incLista(INC, '2026-12', {}).map(x => x.id), ['c', 'a', 'b']);
  assert.deepStrictEqual(U.incLista(INC, '2026-12', 'Jesus').map(x => x.id), ['a'], 'string = persona, accents ignored');
  assert.deepStrictEqual(U.incLista(INC, '2026-12', { p: '~' }).map(x => x.id), ['b']);
  assert.deepStrictEqual(U.incLista(INC, '2026-12', { b: 'huracan' }).map(x => x.id), ['c', 'a']);
  assert.deepStrictEqual(U.incLista(INC, '2026-12', { c: true }).map(x => x.id), ['a'], 'por cobrar = cost and Cobrar a');
  assert.deepStrictEqual(U.incLista(INC, '2026-12', { p: 'Pedro Chan', b: 'Barracuda' }).map(x => x.id), ['c']);
  assert.deepStrictEqual(J(U.incFiltroOps(INC, '2026-12')), { personas: ['Jesús', 'Pedro Chan'], sin: true, barcos: ['Barracuda', 'Huracán', 'La Flaca'] });
  assert.strictEqual(U.incFiltroTxt({ p: '~', b: 'Huracán', c: true }), 'Sin asignar · Huracán · Por cobrar');
  assert.strictEqual(U.incFiltroTxt({}), '');
});
test('round108: Incidencias screen uses a Filtrar button, not an always-visible select', () => {
  const v = html.slice(html.indexOf('incs(){'), html.indexOf('incp(arg){'));
  assert.ok(/data-incfo/.test(v) && /Filtrar/.test(v) && /if\(S\.incFo\)/.test(v) && /data-incfil="\$\{k\}"/.test(v) && /data-incfc/.test(v));
  assert.ok(/on\('\[data-incfq\]'\)/.test(html));
});
// real crew-members answer (19 Dec 2026, Shared Sailing Tour 274513, availability -50044994), trimmed
const CREW = { crew_members: [
  { pk: 70565630, user: { pk: 315419, username: 'alfonso', name: 'Jesús Hernández' }, role: { pk: 18184, unicode: 'Capitan', short_name: 'Capitan' }, note: '' },
  { pk: 70565646, user: { pk: 1, username: 'luis', name: 'Luis Navarro' }, role: { pk: 18185, unicode: 'Marinero', short_name: 'Marinero' }, note: 'Barco: Huracán' }] };
test('round108: crew path from the manifest uri, crew converted to webhook shape and laid over the payload', () => {
  const X = loadNew().ex;
  assert.strictEqual(X.fhCrewPath_('/api/v1/companies/thegaiaexperience/items/274513/availabilities/-50044994/'), 'items/274513/availabilities/-50044994/crew-members/');
  assert.strictEqual(X.fhCrewPath_('/api/v1/companies/x/availabilities/5/'), '');
  const c = X.fhCrewConv_(CREW);
  assert.deepStrictEqual(J(c.map(m => [m.role.short_name, m.role.pk, m.user.name, m.user.username, m.note])), [['Capitan', 18184, 'Jesús Hernández', 'alfonso', ''], ['Marinero', 18185, 'Luis Navarro', 'luis', 'Barco: Huracán']]);
  const b = { pk: 1, availability: { crew_members: [{ role: { short_name: 'Capitan' }, user: { name: 'Viejo', username: 'viejo' } }] }, customers: [] };
  X.fhApply_(b, { cust: {}, res: null, hl: null, crew: c }, 1000, 2000);
  assert.strictEqual(b.availability.crew_members[0].user.name, 'Viejo', 'older reading ignored');
  X.fhApply_(b, { cust: {}, res: null, hl: null, crew: c }, 3000, 2000);
  assert.strictEqual(b.availability.crew_members.length, 2);
  assert.strictEqual(X.roleKey_(b.availability.crew_members[0]), '18184', 'Roles tab matching by role pk keeps working');
  const b2 = { pk: 2, availability: { crew_members: [{ user: { name: 'X' } }] }, customers: [] };
  X.fhApply_(b2, { cust: {}, res: null, hl: null, crew: null }, 3000, 2000);
  assert.strictEqual(b2.availability.crew_members[0].user.name, 'X', 'crew unknown (read failed) keeps the payload');
});
test('round108: fhRefrescarFecha_ reads the crew of each availability once and stores it in the overlay', () => {
  const src = fs.readFileSync(__dirname + '/../apps-script/fhread.gs', 'utf8');
  assert.ok(/fhCrewPath_\(\(mb\.availability \|\| \{\}\)\.uri\)/.test(src) && /!\(av in crewBy\)/.test(src) && /o\.crew = Array\.isArray\(crewBy\[o\.av\]\)/.test(src));
  assert.ok(/if \(ovs\.length\) recomputeSalidas_\(/.test(src), 'crew changes recompute the date even without Reservas changes');
});
test('round108: reader address / key are saved from Configuración avanzada (owner + code), key never returned', () => {
  const X = loadNew().ex;
  assert.ok(X.fhLectorUrlOk_('https://script.google.com/macros/s/AKfycbxON1zk8paoSOdzak_b98b8Cs_LQCsVCnsL478-vDiM9FgtF4lKtwp3PEAeghCnKYdSpQ/exec'));
  assert.ok(!X.fhLectorUrlOk_('https://evil.example.com/exec') && !X.fhLectorUrlOk_('http://script.google.com/macros/s/AKfycbxON1zk8paoSOdzak_b9/exec'));
  const src = fs.readFileSync(__dirname + '/../apps-script/fhread.gs', 'utf8');
  const est = src.slice(src.indexOf('function fhLectorEstado'), src.indexOf('function fhLectorGuardar'));
  assert.ok(/cfgTokenOk_\(pin, token\)/.test(est) && /key: !!p\.getProperty\('FH_READER_KEY'\)/.test(est), 'only whether a key exists');
  const g = src.slice(src.indexOf('function fhLectorGuardar'), src.indexOf('/** Pure: does a scheduled'));
  assert.ok(/cfgTokenOk_\(pin, token\)/.test(g) && /setProperty\('FH_READER_KEY', key\)/.test(g) && !/cfgLog_\([^)]*\bkey\b\)/.test(g), 'key never logged');
  const app = fs.readFileSync(__dirname + '/../apps-script/app.gs', 'utf8');
  assert.ok(/fhLectorEstado: typeof fhLectorEstado/.test(app) && /fhLectorGuardar: typeof fhLectorGuardar/.test(app));
  assert.ok(/data-fhlec/.test(html) && /function fhLecSheet/.test(html) && /type="password"/.test(html.slice(html.indexOf('function fhLecSheet'))));
});
test('round108: crew hint uses Actualizar; getData gives boats per incident; version bumped', () => {
  assert.ok(/fhHint\(d,'¿Cambiaste la tripulación en FareHarbor\?'/.test(html));
  const app = fs.readFileSync(__dirname + '/../apps-script/app.gs', 'utf8');
  assert.ok(/salBoats: salBoats/.test(app) && /x\.barcos = /.test(app));
  assert.ok(/const APP_VER='v1\d\d'/.test(html) && /al-ops-v1\d\d/.test(fs.readFileSync(__dirname + '/../docs/sw.js', 'utf8')));
});
