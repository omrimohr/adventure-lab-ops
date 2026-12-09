// Round 55: departures with no active customer bookings (all rebooked / empty slot) are "No operada": hidden by default
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
function grab(name) { const m = new RegExp('const ' + name + '=([^\\n]+);').exec(html); return m[1]; }
const hasBk = eval('(' + grab('hasBk') + ')'), isCanc = eval('(' + grab('isCanc') + ')');
const noOp = eval('(' + grab('noOp') + ')');
test('noOp: no active bookings and not cancelled → not operated; normal and cancelled departures are not', () => {
  assert.strictEqual(noOp({ bookings: [], cn: null }), true);
  assert.strictEqual(noOp({ bookings: [{}], cn: null }), false);
  assert.strictEqual(noOp({ bookings: [], cn: { all: true } }), false);
  assert.strictEqual(noOp({ cn: null }), false, 'no bookings list = unknown, not hidden');
});
test('wiring: hidden by default, shown with filter Canceladas / mode Todas / when it has a cost; own card; status canc; v49', () => {
  assert.ok(/const cancShow=\(d,mode,filt\)=>noOp\(d\)\?\(filt==='canc'\|\|mode==='todas'\|\|cancTot\(d\)!==0\)/.test(html));
  assert.ok(/test:d=>isCanc\(d\)\|\|noOp\(d\)/.test(html) && /if\(noOp\(d\)\)return noOpCard/.test(html) && /No operada/.test(html));
  assert.ok(/if\(isCanc\(d\)\|\|noOp\(d\)\|\|d\.sg\)return 'canc'/.test(html));
  assert.ok(/const APP_VER='v\d+'/.test(html) && /al-ops-v\d+/.test(sw));
});
