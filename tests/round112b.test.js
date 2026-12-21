// Round 112b: FH reader crew — repeated role / user objects come as {cls, uri} only; resolve them by uri.
const assert = require('assert');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
test('round112b: fhCrewConv_ resolves a repeated role by uri (real answer shape, 20 Dec 2026, availability 2010808768)', () => {
  const R = '/api/v1/companies/thegaiaexperience/roles/18184/';
  const d = { crew_members: [
    { pk: 1, user: { uri: '/u/ignacio2001/', pk: 316063, username: 'ignacio2001', name: 'Ignacio Arceo' }, role: { cls: 'Role', uri: R, pk: 18184, unicode: 'Capitan', short_name: 'Capitan' }, note: '' },
    { pk: 2, user: { uri: '/u/armando/', pk: 313067, username: 'armando', name: 'Armando Jiménez Rincón' }, role: { cls: 'Role', uri: R }, note: '' },
    { pk: 3, user: { uri: '/u/ignacio2001/' }, role: { cls: 'Role', uri: '/api/v1/companies/thegaiaexperience/roles/18185/' }, note: 'x' }] };
  const c = E.fhCrewConv_(d);
  assert.strictEqual(c[1].role.pk, 18184); assert.strictEqual(c[1].role.short_name, 'Capitan');
  assert.strictEqual(c[2].role.pk, 18185); assert.strictEqual(c[2].user.name, 'Ignacio Arceo'); assert.strictEqual(c[2].user.pk, 316063);
  assert.strictEqual(c[0].role.short_name, 'Capitan');
});
