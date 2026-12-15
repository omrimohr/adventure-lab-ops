// Round 81: getSheetByName throws "Sheet <id> not found" on a broken sheet entry; fall back to getSheets().
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./lib');
const dir = path.join(__dirname, '..', 'apps-script');
const code = fs.readFileSync(path.join(dir, 'Code.gs'), 'utf8');
const f = new Function(code.match(/function sheetByName_[\s\S]*?\n\}/)[0] + '; return sheetByName_;')();
const sh = n => ({ getName: () => n });
test('sheetByName_ uses getSheetByName when it works', () => {
  const ss = { getSheetByName: n => (n === 'Tours' ? 'T' : null), getSheets: () => { throw new Error('unused'); } };
  assert.strictEqual(f(ss, 'Tours'), 'T');
  assert.strictEqual(f(ss, 'Nope'), null);
});
test('sheetByName_ falls back to getSheets when getSheetByName throws', () => {
  const tours = sh('Tours');
  const ss = { getSheetByName: () => { throw new Error('Exception: Sheet 531246965 not found'); }, getSheets: () => [sh('Raw'), tours] };
  assert.strictEqual(f(ss, 'Tours'), tours);
  assert.strictEqual(f(ss, 'Missing'), null);
});
test('no direct ss.getSheetByName left outside the helper', () => {
  ['Code.gs', 'app.gs', 'activos.gs', 'vendedores.gs'].forEach(fn => {
    const s = fs.readFileSync(path.join(dir, fn), 'utf8').replace(/function sheetByName_[\s\S]*?\n\}/, '');
    assert.ok(!/\.getSheetByName\(/.test(s), fn);
  });
});
