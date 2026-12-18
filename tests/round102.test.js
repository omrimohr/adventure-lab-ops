// Round 102: Google transient errors logged by any step (e.g. a migration timeout) count as esperas, not errores.
const assert = require('assert');
const { loadNew, test } = require('./lib');
test('esperaErr_: Google timeouts are waits; real errors stay errors', () => {
  const E = loadNew().ex;
  assert.ok(E.esperaErr_('Exception: Service Spreadsheets timed out while accessing document with id 1vGI…'));
  assert.ok(E.esperaErr_('Sin candado: guardado en Raw'));
  assert.ok(E.esperaErr_("Cortado por Google en 'prep x' a los 5 s"));
  assert.ok(E.esperaErr_("We're sorry, a server error occurred. Please wait a bit and try again."));
  assert.ok(!E.esperaErr_('TypeError: Cannot read properties of undefined'));
  assert.ok(!E.esperaErr_('Falta el costo'));
});
