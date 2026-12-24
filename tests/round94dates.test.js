// Round 94 (fechas): one date bar + one sheet + one field everywhere. Pure helpers of the PURE block + wiring.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { J, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const names = 'dbDay dbMonthName dbRange dbLabel dbMonthShift dbMonthRange dbStep dbCan dbPeriod dbToday dbIsCurrent dbDays dbSum dbPresets dbPresetOn dbPick dbDayOk dbNavLimits dbCells dbMonths dbFieldText dbAddYear dbHtml wkStart addD'.split(' ');
const U = vm.runInNewContext(m[1] + '\n({' + names.join(',') + '})', { svgI: k => '<svg data-i="' + k + '"/>' });
const T = '2026-12-17';   // jueves

test('labels: day, week, month, range (same month / month change / year change)', () => {
  assert.strictEqual(U.dbDay('2026-12-16'), 'Mié 16 dic');
  assert.strictEqual(U.dbLabel('day', '2026-12-16', T), 'Mié 16 dic');
  assert.strictEqual(U.dbLabel('day', '2027-01-04', T), 'Lun 4 ene 2027', 'other year → year shown');
  assert.strictEqual(U.dbLabel('week', '2026-12-14'), 'Semana 14 – 20 dic');
  assert.strictEqual(U.dbLabel('week', '2026-11-26'), 'Semana 26 nov – 2 dic');
  assert.strictEqual(U.dbLabel('week', '2026-12-28'), 'Semana 28 dic 2026 – 3 ene 2027');
  assert.strictEqual(U.dbLabel('month', '2026-12'), 'Diciembre 2026');
  assert.strictEqual(U.dbLabel('range', { a: '2026-12-01', b: '2026-12-17' }), '1 – 17 dic');
  assert.strictEqual(U.dbLabel('range', { a: '2026-11-28', b: '2026-12-04' }), '28 nov – 4 dic');
  assert.strictEqual(U.dbLabel('range', { a: '2026-12-05', b: '2026-12-05' }), 'Sáb 5 dic');
});
test('stepping per unit: day ±1, week ±7, month ±1 (year wrap); limits stop it', () => {
  assert.strictEqual(U.dbStep('day', '2026-12-31', 1), '2027-01-01');
  assert.strictEqual(U.dbStep('week', '2026-12-14', -1), '2026-12-07');
  assert.strictEqual(U.dbStep('month', '2026-01', -1), '2025-12');
  assert.strictEqual(U.dbStep('month', '2026-12', 1), '2027-01');
  // ronda 138: ranges step too — a month (whole or up to today) → month, anything else → same length; max cuts the end
  const j = x => JSON.parse(JSON.stringify(x)), rs = (a, b, n) => j(U.dbStep('range', { a: a, b: b }, n, '2026-12-24'));
  assert.deepStrictEqual(rs('2026-12-01', '2026-12-24', -1), { a: '2026-11-01', b: '2026-11-30' });
  assert.deepStrictEqual(rs('2026-11-01', '2026-11-30', 1), { a: '2026-12-01', b: '2026-12-24' });
  assert.deepStrictEqual(rs('2026-01-01', '2026-01-31', -1), { a: '2025-12-01', b: '2025-12-31' });
  assert.deepStrictEqual(rs('2026-12-07', '2026-12-13', 1), { a: '2026-12-14', b: '2026-12-20' });
  assert.deepStrictEqual(rs('2026-12-14', '2026-12-20', 1), { a: '2026-12-21', b: '2026-12-24' });
  assert.deepStrictEqual(rs('2026-12-05', '2026-12-05', -1), { a: '2026-12-04', b: '2026-12-04' });
  assert.strictEqual(U.dbCan('range', { a: '2026-12-01', b: '2026-12-24' }, 1, { max: '2026-12-24' }), false);
  assert.strictEqual(U.dbCan('range', { a: '2026-12-01', b: '2026-12-24' }, -1, { max: '2026-12-24' }), true);
  assert.strictEqual(U.dbCan('day', T, 1, { max: T }), false); assert.strictEqual(U.dbCan('day', T, -1, { max: T }), true);
  assert.strictEqual(U.dbCan('week', '2026-12-14', 1, { max: '2026-12-14' }), false);
  assert.strictEqual(U.dbCan('week', '2026-11-30', -1, { min: '2026-11-30' }), false);
  assert.strictEqual(U.dbCan('month', '2026-11', -1, { min: '2026-11' }), false, 'Reporte mensual starts in Nov 2026');
  assert.strictEqual(U.dbCan('month', '2026-12', 1, { max: '2026-12' }), false);
  assert.strictEqual(U.dbCan('day', T, 1, {}), true, 'Operación: no limit');
});
test('week starts: Monday weeks (reports) and pay week (jueves / lunes)', () => {
  assert.strictEqual(U.wkStart('2026-12-17', 'lunes'), '2026-12-14');
  assert.strictEqual(U.wkStart('2026-12-17', 'jueves'), '2026-12-17');
  assert.strictEqual(U.wkStart('2026-12-16', 'jueves'), '2026-12-10');
  assert.strictEqual(U.dbToday('week', T, 'jueves'), '2026-12-17'); assert.strictEqual(U.dbToday('week', T, 'lunes'), '2026-12-14');
  assert.strictEqual(U.dbToday('month', T), '2026-12'); assert.strictEqual(U.dbToday('range', T), null);
  assert.deepStrictEqual(J(U.dbPeriod('week', '2026-12-10')), { a: '2026-12-10', b: '2026-12-16' });
  assert.deepStrictEqual(J(U.dbPeriod('month', '2026-02')), { a: '2026-02-01', b: '2026-02-28' });
  // «Hoy» only when NOT on the current day / week / month; never for a free range
  assert.strictEqual(U.dbIsCurrent('day', T, T), true); assert.strictEqual(U.dbIsCurrent('day', '2026-12-16', T), false);
  assert.strictEqual(U.dbIsCurrent('week', '2026-12-10', T, 'jueves'), false); assert.strictEqual(U.dbIsCurrent('week', '2026-12-17', T, 'jueves'), true);
  assert.strictEqual(U.dbIsCurrent('week', '2026-12-14', T, 'lunes'), true);
  assert.strictEqual(U.dbIsCurrent('month', '2026-11', T), false); assert.strictEqual(U.dbIsCurrent('range', { a: 'a', b: 'b' }, T), true);
});
test('range pick: start, end, swapped when reversed, same day twice = one day, a third tap starts over', () => {
  let s = J(U.dbPick('range', { a: '2026-12-01', b: '2026-12-05', phase: 0 }, '2026-12-10'));
  assert.deepStrictEqual(s, { a: '2026-12-10', b: null, phase: 1 });
  assert.deepStrictEqual(J(U.dbPick('range', s, '2026-12-14')), { a: '2026-12-10', b: '2026-12-14', phase: 0 });
  assert.deepStrictEqual(J(U.dbPick('range', s, '2026-12-03')), { a: '2026-12-03', b: '2026-12-10', phase: 0 });
  assert.deepStrictEqual(J(U.dbPick('range', s, '2026-12-10')), { a: '2026-12-10', b: '2026-12-10', phase: 0 });
  assert.deepStrictEqual(J(U.dbPick('day', {}, '2026-12-09')), { a: '2026-12-09', b: '2026-12-09', phase: 0 });
  assert.deepStrictEqual(J(U.dbPick('week', {}, '2026-12-17', 'lunes')), { a: '2026-12-14', b: '2026-12-20', phase: 0 }, 'any day selects Mon–Sun');
  assert.deepStrictEqual(J(U.dbPick('week', {}, '2026-12-17', 'jueves')), { a: '2026-12-17', b: '2026-12-23', phase: 0 }, 'pay week = Thu–Wed');
  assert.deepStrictEqual(J(U.dbPick('week', {}, '2026-12-16', 'jueves')), { a: '2026-12-10', b: '2026-12-16', phase: 0 });
});
test('month grid of the sheet: Monday first, today ring, band for range / week, disabled outside min / max', () => {
  const g = U.dbCells(2026, 11, { unit: 'range', a: '2026-12-01', b: '2026-12-17', today: T, max: T });
  assert.strictEqual(g.lead, 1, '1 dic 2026 is a Tuesday');
  assert.strictEqual(g.cells.length, 31);
  const c = d => g.cells[d - 1];
  assert.ok(c(1).cls.includes('sel') && c(1).cls.includes('s') && c(17).cls.includes('e') && c(17).cls.includes('sel') && c(17).cls.includes('tdy'));
  assert.ok(c(8).cls.includes('band') && !c(8).cls.includes('rs') && !c(8).cls.includes('re'));
  assert.ok(c(7).cls.includes('rs') && c(14).cls.includes('rs'), 'Monday inside the band rounds its left edge');
  assert.ok(c(13).cls.includes('re'), 'Sunday rounds its right edge');
  assert.ok(c(18).dis && c(18).cls.includes('dis') && !c(17).dis);
  const w = U.dbCells(2026, 11, { unit: 'week', a: '2026-12-14', b: '2026-12-20', today: T, max: '2026-12-14', dia: 'lunes' });
  assert.ok(w.cells[16].cls.includes('w') && !w.cells[19].dis, 'future days of the current week stay selectable (in band)');
  assert.ok(w.cells[20].dis, 'next week is disabled');
  const d = U.dbCells(2026, 11, { unit: 'day', a: '2026-12-09', today: T, min: '2026-12-05' });
  assert.ok(d.cells[8].cls.includes('sel') && d.cells[3].dis && !d.cells[4].dis);
  assert.deepStrictEqual(J(U.dbNavLimits('week', { min: '2026-11-30', max: '2026-12-14' })), { lo: '2026-11', hi: '2026-12' });
  assert.deepStrictEqual(J(U.dbNavLimits('day', {})), { lo: null, hi: null });
  const mm = U.dbMonths(2026, { min: '2026-11', max: '2026-12', sel: '2026-12', today: T });
  assert.strictEqual(mm.length, 12);
  assert.deepStrictEqual(J(mm.filter(x => !x.dis).map(x => x.k)), ['2026-11', '2026-12']);
  assert.ok(mm[11].sel && mm[11].cur && mm[0].l === 'Ene');
});
test('presets: day / week / month / range, with the pay-week start day', () => {
  const l = (u, keys, dia) => Array.from(U.dbPresets(u, T, dia || 'lunes', keys)).map(p => p.l + '=' + (typeof p.v === 'object' ? p.v.a + '..' + p.v.b : p.v));
  assert.deepStrictEqual(l('day', ['hoy', 'ayer', 'antier']), ['Hoy=2026-12-17', 'Ayer=2026-12-16', 'Antier=2026-12-15']);
  assert.deepStrictEqual(l('week'), ['Esta semana=2026-12-14', 'Semana pasada=2026-12-07', 'Hace 2 semanas=2026-11-30']);
  assert.deepStrictEqual(l('week', ['sem', 'sempas'], 'jueves'), ['Esta semana=2026-12-17', 'Semana pasada=2026-12-10']);
  assert.deepStrictEqual(l('month'), ['Este mes=2026-12', 'Mes pasado=2026-11']);
  assert.deepStrictEqual(l('range'), ['Hoy=2026-12-17..2026-12-17', 'Esta sem.=2026-12-14..2026-12-20', 'Sem. pasada=2026-12-07..2026-12-13', 'Este mes=2026-12-01..2026-12-31', 'Mes pasado=2026-11-01..2026-11-30']);
  assert.deepStrictEqual(l('range', ['sem', 'sempas', 'mes', 'mespas'], 'jueves').slice(0, 2), ['Esta sem.=2026-12-17..2026-12-23', 'Sem. pasada=2026-12-10..2026-12-16']);
  const p = Array.from(U.dbPresets('range', T, 'lunes'));
  assert.strictEqual(U.dbPresetOn('range', p[3], { a: '2026-12-01', b: '2026-12-31' }), true);
  assert.strictEqual(U.dbPresetOn('range', p[3], { a: '2026-12-01', b: '2026-12-17' }), false);
  assert.strictEqual(U.dbPresetOn('month', { v: '2026-12' }, { k: '2026-12' }), true);
  assert.strictEqual(U.dbPresetOn('day', { v: undefined }, { a: T }), false, 'action chips (Sin vencimiento) are never "on"');
  assert.strictEqual(U.dbAddYear('2026-12-17'), '2027-12-17'); assert.strictEqual(U.dbAddYear('2028-02-29'), '2029-02-28');
});
test('summary lines and field text', () => {
  assert.deepStrictEqual(Array.from(U.dbSum('day', T, { today: T })), ['Jue 17 dic 2026', 'hoy']);
  assert.deepStrictEqual(Array.from(U.dbSum('day', '2026-12-16', { today: T })), ['Mié 16 dic 2026', 'ayer']);
  assert.deepStrictEqual(Array.from(U.dbSum('range', { a: '2026-12-01', b: '2026-12-17' })), ['1 – 17 dic', '17 días']);
  assert.deepStrictEqual(Array.from(U.dbSum('range', { a: '2026-12-05', b: '2026-12-05' })), ['Sáb 5 dic', '1 día']);
  assert.deepStrictEqual(Array.from(U.dbSum('week', '2026-11-30', { note: 'cerrada ✓' })), ['Semana 30 nov – 6 dic', 'cerrada ✓'], 'closed marker travels in the sheet summary');
  assert.strictEqual(U.dbFieldText('', T), 'Elegir fecha');
  assert.strictEqual(U.dbFieldText(T, T), 'Hoy · Jue 17 dic'); assert.strictEqual(U.dbFieldText('2026-12-16', T), 'Ayer · Mié 16 dic');
  assert.strictEqual(U.dbFieldText('2027-08-20', T), 'Vie 20 ago 2027');
});
test('bar html: arrows for every unit (ronda 138: ranges too, no chevron down); Hoy outside the bar', () => {
  const d = U.dbHtml({ key: 'op', unit: 'day', label: 'Mié 16 dic', prev: true, next: false, hoy: true });
  assert.ok(/data-dbs="op" data-dbn="-1"/.test(d) && /data-dbn="1" disabled/.test(d) && /data-dbo="op"/.test(d) && /data-dbh="op"/.test(d) && !/data-dbn="-1" disabled/.test(d));
  assert.ok(d.indexOf('class="hoy"') > d.indexOf('</div>'), 'Hoy sits outside the bar');
  const r = U.dbHtml({ key: 'sr', unit: 'range', label: '1 – 17 dic', prev: true, next: false, hoy: false });
  assert.ok(/data-dbn="-1" /.test(r) && /data-dbn="1" disabled/.test(r) && !/data-i="down"/.test(r) && !/data-dbh/.test(r) && /data-i="cal"/.test(r));
  assert.ok(/<span class="lbl">Semana 14 – 20 dic<\/span>/.test(U.dbHtml({ key: 'rp', unit: 'week', label: 'Semana 14 – 20 dic', prev: true, next: true })));
});

test('wiring: every date choice uses the bar / field; old pickers are gone', () => {
  const code = html.replace(/\/\/[^\n]*/g, '');
  ['op', 'sr', 'ev', 'rp', 'est', 'rm', 'gas', 'inc'].forEach(k => assert.ok(code.indexOf("dbBar('" + k + "'") > 0, 'dbBar ' + k));
  ['sDate', 'crD', 'ccH', 'auV', 'tnV', 'ceVal'].forEach(k => assert.ok(code.indexOf("dateField('" + k + "'") > 0, 'dateField ' + k));
  assert.ok(!/type="date"/.test(code) && !/type=date/.test(code), 'no native date input left');
  ['data-srcal', 'data-evpill', 'data-evcal', 'data-cal=', 'data-calday', 'data-calnav', 'data-rmmes', 'data-gasmes', 'data-rpsem', 'data-estsem', 'data-incmes', 'data-srp', 'rpchips', 'class="dnav"', 'class="evnav"', 'function openSrCal', 'function openCal', 'function calMonth', 'calCells', 'srPick', 'function openEvPeriod']
    .forEach(k => assert.ok(code.indexOf(k) < 0, 'old picker gone: ' + k));
  ['data-dbs', 'data-dbo', 'data-dbh', 'data-dfield', 'dsClick(on,t)', 'data-dsd', 'data-dsok', 'data-dsp'].forEach(k => assert.ok(code.indexOf(k) > 0, k));
  // screens keep their loading / caching paths
  assert.ok(/onPick:v=>\{r\.desde=v\.a;r\.hasta=v\.b;srFetch\(\)\}/.test(code) && /onPick:v=>rpFetch\(v\)/.test(code) && /onPick:v=>rmFetch\(v\)/.test(code) && /onPick:v=>\{S\.gas\.mes=v;gasFetch\(\)\}/.test(code));
  assert.ok(/onPick:\(v,k\)=>\{setDate\(v\);if\(k!=='step'&&k!=='hoy'\)goTop\(\)\}/.test(code), 'Operación: setDate / goTop as before');
});
test('Eventuales keeps week vs range behaviour: pay-week start day, week snap, month mode, Marcar pagado only in week mode', () => {
  const code = html.replace(/\/\/[^\n]*/g, '');
  const ev = /function evHead\(\)\{[\s\S]*?\n\}\n/.exec(code)[0];
  assert.ok(/dia=S\.config\.semana_pago/.test(ev) && /unit:'week',value:S\.wk,dia/.test(ev) && /sheetUnit:'range'/.test(ev) && /stepLim:\{\}/.test(ev));
  const ap = /function evApply\(v\)\{[\s\S]*?\n\}\n/.exec(code)[0];
  assert.ok(/v\.a===wkStart\(v\.a,dia\)&&v\.b===addD\(v\.a,6\)/.test(ap) && /S\.evp=null;setWk\(v\)/.test(ap) && /dbMonthRange\(v\)/.test(ap));
  assert.ok(/data-pay/.test(code) && /if\(S\.evp\)return V\.evrange\(\)/.test(code));
});
test('forms: hidden input keeps $(id).value; Vence quick chips (+1 año, Sin vencimiento) wired to No vence; min / max rules kept', () => {
  const code = html.replace(/\/\/[^\n]*/g, '');
  assert.ok(/<input type="hidden" id="\$\{esc\(id\)\}" value="\$\{esc\(v\)\}"/.test(code) && /inp\.dispatchEvent\(new Event\('input',\{bubbles:true\}\)\)/.test(code));
  assert.ok(/quick:\[\{k:'1y',l:'\+1 año',v:dbAddYear\(TODAY\)\},\{k:'nv',l:'Sin vencimiento',fn:\(\)=>auSetNv\(true\)\}\]/.test(code) && /function auSetNv\(on\)/.test(code) && /dfDisable\('auV',au\.noVence\)/.test(code));
  assert.ok(/dateField\('crD',\{label:'Desde',value:TODAY,max:TODAY/.test(code) && /dateField\('ccH',\{label:'Arreglado el',value:TODAY,min:c\.desde,max:TODAY/.test(code) && /dateField\('tnV',\{label:'Fecha(?: límite)?',value:[^,]+,min:TODAY/.test(code));
  assert.ok(!/dateField\('sDate',\{[^}]*(min|max):/.test(code), '+ Gasto date had no limits');
});
test('history: a date sheet opened over a form is its own history entry (back closes only it)', () => {
  assert.ok(/let hd=0,hLoc='',shOpen=false,pkOpen=false,/.test(html) && /if\(pkOpen\)\{pkOpen=false;dsPopClose\(\)\}/.test(html));
  assert.ok(/function closeSheet\(\)\{bkCtx=null;DS=null;if\(pkOpen\)/.test(html));
});
test('version: APP_VER = sw CACHE', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(Number(v.slice(1)) >= 86); assert.ok(fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8').indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});
