// Round 100: pay week Monday–Sunday + pay day label (owner only, no code), stock report weeks start Monday
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const ctx = {}; vm.createContext(ctx); vm.runInContext(m[1] + '\n;this.evPayDate=evPayDate;this.evPayTxt=evPayTxt;this.evWeekTxt=evWeekTxt;', ctx);
const E = loadNew().ex;
test('round 100: pay day = first chosen weekday after the pay week ends', () => {
  assert.strictEqual(ctx.evPayDate('2026-12-14', 'martes'), '2026-12-22');
  assert.strictEqual(ctx.evPayDate('2026-12-14', 'lunes'), '2026-12-21');
  assert.strictEqual(ctx.evPayDate('2026-12-14', 'domingo'), '2026-12-27');
  assert.strictEqual(ctx.evWeekTxt('lunes'), 'Semana de lunes a domingo');
  assert.strictEqual(ctx.evWeekTxt('jueves'), 'Semana de jueves a miércoles');
  assert.ok(/^Se paga el martes 22/.test(ctx.evPayTxt('2026-12-14', 'martes')));
});
test('round 100: Config dia_pago (default martes, any weekday)', () => {
  assert.strictEqual(E.configFromRows_([]).dia_pago, 'martes');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(E.validateConfig_('dia_pago', 'Miércoles'))), { key: 'dia_pago', value: 'miercoles' });
  assert.throws(() => E.validateConfig_('dia_pago', 'x'));
});
test('round 100: migration sets semana_pago and semana_inicio to lunes once, unconditionally; API owner only', () => {
  assert.ok(/function migratePagoSemana20261218_\(ss\) \{ const a = r63Config_\(ss, MIG_R100_PAY, 'semana_pago', 'lunes', null\), b = r63Config_\(ss, MIG_R100_INI, 'semana_inicio', 'lunes', null\)/.test(code));
  assert.ok(/prepAgotado_\(\)\) migratePagoSemana20261218_\(ss\)/.test(code));
  assert.ok(/function setPagoEventuales\(pin, semana, pago\) \{\n  const u = cfgOwner_\(pin\);/.test(app));
  assert.ok(/setPagoEventuales: setPagoEventuales/.test(app));
});
test('round 100: Eventuales shows the pay line; Cambiar only for the owner', () => {
  assert.ok(/mode==='week'\?evPayRow\(\)/.test(html));
  assert.ok(/const own=S\.cfgAv&&S\.role==='admin'/.test(html));
  assert.ok(/srv\('setPagoEventuales',EVPC\.s,EVPC\.p\)/.test(html));
});
