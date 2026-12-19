// Round 45: Personas (future day summary) excludes day passes; they are shown apart ("· day pass N").
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
test('Personas excludes day passes and shows them apart', () => {
  assert.ok(/<div class="k">Personas<\/div><div class="bigv">\$\{dact\.filter\(d=>!isPase\(d\)\)/.test(html));
  assert.ok(html.indexOf("' · day pass '+dp") >= 0);
});

// Cost % is measured on TOURS only (rentals and day passes shown apart); colour rule.
const vm = require('vm');
const cc = vm.runInNewContext(/const costCls=[^\n]*/.exec(html)[0].replace(/\/\/.*$/, '') + '\ncostCls');
test('costCls boundaries 33 / 40 / 80 (round 103)', () => {
  assert.strictEqual(cc(null), ''); assert.strictEqual(cc(0), 'ok'); assert.strictEqual(cc(33), 'ok');
  assert.strictEqual(cc(34), ''); assert.strictEqual(cc(40), ''); assert.strictEqual(cc(41), 'warn');
  assert.strictEqual(cc(80), 'warn'); assert.strictEqual(cc(81), 'bad');
});
test('summary: Ingreso / Costo only over tours, extra line for rentals and day passes', () => {
  assert.ok(html.indexOf('const isTour=d=>!isRenta(d)&&!isPase(d)') >= 0);
  assert.ok(/forEach\(d=>\{if\(!isTour\(d\)\)\{/.test(html));
  assert.ok(html.indexOf("+ Rentas/pases ${fmt0(xGross)}`+(xMiss?' · neto pendiente':` · neto ${fmt0(xNet)}`)") >= 0);
  assert.ok(html.indexOf('+ Rentas/pases ${fmt0(xg)} reservado') >= 0);
  assert.ok(html.indexOf('dact.filter(isTour).reduce') >= 0);
  assert.ok(/class="bigv\$\{costCls\(pct\)/.test(html) && html.indexOf("pct+' %'") >= 0 && html.indexOf("'neto '+fmt(netSum)") >= 0 && /class="bigv g">\$\{fmt\(grossSum\)\}/.test(html));
});
test('card and detail colour the cost % with costCls (tours only)', () => {
  assert.ok(/isTour\(d\)\?Math\.round\(cc\.tot\/n\*100\)/.test(html));
  assert.ok(/Costo %<\/span><span class="v\$\{n&&isTour\(d\)&&costCls/.test(html));
});
test('card: bruto big, neto small beneath, costo on line 3; quiet rows stack bruto / neto', () => {
  assert.ok(html.indexOf("d.gross===null||d.gross===undefined||d.gross===''?'—':fmt(d.gross)") >= 0 && html.indexOf("'neto '+fmt(n)+(est?' est.':'')") >= 0);
  assert.ok(html.indexOf("'costo —'") >= 0 && /class="cpl \$\{cpc!==null/.test(html));
  assert.ok(/<span class="l3 l3a">[^`]*\$\{cpT\}<\/span>/.test(html), 'costo label lives on line 3 (resources row)');
  assert.ok(html.indexOf('<span class="mst">') >= 0 && html.indexOf('class="mns">neto ${fmt(nq)}') >= 0 && html.indexOf("fut?'':nq===null") >= 0);
  assert.ok(html.indexOf('<small>bruto</small>') < 0, 'no net-first money2 left');
});
