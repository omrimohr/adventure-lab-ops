// Round 62: boat resources show "N pax" (guests assigned, not capacity) + hint to refresh after changing boats in FareHarbor
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const resNorm = eval('(' + /const resNorm=([^\n]+);/.exec(html)[1] + ')');
const esBarcoRes = eval('(' + /const esBarcoRes=([^\n]+);/.exec(html)[1] + ')');
const boats = ['La Flaca', 'El Rey', 'Huracán', 'Barracuda', 'La Ramona', 'General'];
test('esBarcoRes: boats by name (accents / prefixes ignored); kayaks and "General" are not boats', () => {
  assert.ok(esBarcoRes('La Flaca', boats) && esBarcoRes('Catamarán _ Huracán', boats) && esBarcoRes('Barco techado _ La Ramona', boats));
  assert.ok(!esBarcoRes('Double Kayak - The Yak', boats) && !esBarcoRes('Tablas de SUP [Yak]', boats) && !esBarcoRes('General', boats));
});
test('wiring: " pax" after boat units, hint under Resources', () => {
  assert.ok(/esBarcoRes\(r\.name,S\.boats\)\?' pax':''/.test(html));
  assert.ok(/¿Cambiaste los barcos en FareHarbor\? Agrega una nota a una reserva para actualizar\./.test(html));
});
