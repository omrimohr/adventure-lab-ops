// Round 65: flush sheet writes inside the trigger's try, so a Google timeout while saving is a logged "temporal" (no failure e-mail).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./lib');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
test('rebuildFinanzas flushes inside the try (timeouts while saving are caught as temporal)', () => {
  const body = code.slice(code.indexOf('function rebuildFinanzas()'), code.indexOf('function rebuildFinanzasCuerpo_'));
  assert.ok(/try \{ r = rebuildFinanzasCuerpo_\(\); SpreadsheetApp\.flush\(\); \}/.test(body));
  assert.ok(/try \{ SpreadsheetApp\.flush\(\); \} catch \(eF\) \{ if \(!esErrorTemporal_\(eF\)\) throw eF; \}/.test(body));
  const m = code.match(/function esErrorTemporal_[\s\S]*?\n\}/)[0];
  const f = new Function(m + '; return esErrorTemporal_;')();
  assert.ok(f(new Error('Service Spreadsheets timed out while accessing document with id x')));
  assert.ok(f(new Error("We're sorry, a server error occurred. Please wait a bit and try again.")));
});
