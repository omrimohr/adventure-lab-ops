// Test helpers: load the Apps Script .gs files in a vm (no npm deps) with stubs for Google services.
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const OLD_REF = process.env.OLD_REF || 'c5177f3'; // last commit before the pk-mapping work

function utilities() {
  const OFF = -5 * 3600000; // America/Cancun is UTC-5 all year
  const p2 = n => String(n).padStart(2, '0');
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (alg, s) => Array.from(crypto.createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pattern) => {
      const x = new Date(new Date(d).getTime() + OFF);
      const parts = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) };
      return pattern.replace(/yyyy|MM|dd|HH|mm/g, k => parts[k]);
    }
  };
}

/** Runs the sources in one shared context (like the Apps Script project). Returns {ctx, ex (merged exports), get(name)} */
function loadGs(sources, extraGlobals) {
  const sandbox = Object.assign({ module: { exports: {} }, Utilities: utilities(), console: console, Date: Date, JSON: JSON, Math: Math, Number: Number, String: String, Object: Object, Array: Array }, extraGlobals || {});
  const ctx = vm.createContext(sandbox);
  const ex = {};
  sources.forEach(src => {
    sandbox.module.exports = {};
    vm.runInContext(src, ctx, { filename: 'gs' });
    Object.assign(ex, sandbox.module.exports);
  });
  if (!(extraGlobals && extraGlobals.KEEP_NOCHE)) vm.runInContext("if (typeof NOCHE_DESDE !== 'undefined') { NOCHE_DESDE = 0; NOCHE_HASTA = 0; }", ctx); // round 104: no night pause in tests (they run at any hour)
  return { ctx, ex, get: name => vm.runInContext(name, ctx) };
}
const read = f => fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8');
const gitShow = f => cp.execFileSync('git', ['show', OLD_REF + ':apps-script/' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const loadNew = extra => loadGs([read('Code.gs'), read('app.gs'), read('activos_seed.gs'), read('activos.gs'), read('fhread.gs'), read('fhmcp.gs'), read('reviews.gs'), read('respaldo.gs'), read('cuentas.gs')], extra);
const loadOld = () => loadGs([gitShow('Code.gs'), gitShow('app.gs')]);
// results from another realm → plain JSON (assert-friendly)
const J = v => JSON.parse(JSON.stringify(v === undefined ? null : v));

// ---------- tiny test runner ----------
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
async function runAll() {
  let ok = 0, fail = 0;
  for (const [name, fn] of tests) {
    try { await fn(); ok++; console.log('  ok   ' + name); }
    catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String((e && e.stack) || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  console.log('\n' + ok + ' passed, ' + fail + ' failed');
  return fail;
}

// ---------- minimal in-memory Spreadsheet (just what Code.gs/app.gs use) ----------
function fakeSpreadsheet() {
  const sheets = {};
  const mk = name => {
    const d = { name, rows: [], frozen: 0 };
    const grow = (r, c) => { while (d.rows.length < r) d.rows.push([]); d.rows.forEach(x => { while (x.length < c) x.push(''); }); };
    const sh = {
      _d: d,
      getName: () => name,
      getLastRow: () => { let l = 0; d.rows.forEach((r, i) => { if (r.some(v => v !== '' && v !== null && v !== undefined)) l = i + 1; }); return l; },
      getLastColumn: () => Math.max(26, ...d.rows.map(r => r.length)),
      getMaxColumns: () => Math.max(26, ...d.rows.map(r => r.length)),
      insertColumnsAfter: () => {},
      setFrozenRows: n => { d.frozen = n; },
      appendRow: vals => { const r = sh.getLastRow() + 1; grow(r, vals.length); d.rows[r - 1] = vals.slice(); },
      insertRowBefore: () => {},
      deleteRows: (row, n) => { d.rows.splice(row - 1, n); },
      insertRowsBefore: (row, n) => { for (let i = 0; i < n; i++) d.rows.splice(row - 1, 0, []); },
      getParent: () => ss,
      getRange: (r, c, nr, nc) => {
        nr = nr || 1; nc = nc || 1;
        const rng = {
          getValues: () => { grow(r + nr - 1, c + nc - 1); return d.rows.slice(r - 1, r - 1 + nr).map(x => { const o = x.slice(c - 1, c - 1 + nc); while (o.length < nc) o.push(''); return o; }); },
          getDisplayValues: () => rng.getValues(),
          getValue: () => rng.getValues()[0][0],
          setValues: vals => { grow(r + vals.length - 1, c + (vals[0] || []).length - 1); vals.forEach((row, i) => row.forEach((v, j) => { d.rows[r - 1 + i][c - 1 + j] = v; })); return rng; },
          setValue: v => rng.setValues([[v]]),
          clearContent: () => { grow(r + nr - 1, c + nc - 1); for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) d.rows[r - 1 + i][c - 1 + j] = ''; return rng; },
          setFontWeight: () => rng, setNumberFormat: () => rng,
          createTextFinder: txt => ({ matchEntireCell: () => ({ findNext: () => {
            for (let i = 0; i < nr; i++) if (String((d.rows[r - 1 + i] || [])[c - 1]) === String(txt)) return { getRow: () => r + i };
            return null; } }) })
        };
        return rng;
      },
      clear: () => { d.rows = []; }
    };
    return sh;
  };
  const ss = {
    _sheets: sheets,
    getId: () => 'fake-ss-id',
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => { sheets[n] = mk(n); return sheets[n]; },
    getSheets: () => Object.values(sheets)
  };
  return ss;
}
function fakeEnv(ss) {
  const props = {};
  let lockFree = true;
  return {
    props, setLockBusy: busy => { lockFree = !busy; },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props), setProperties: o => { Object.keys(o).forEach(k => { props[k] = String(o[k]); }); } }) },
    LockService: { getScriptLock: () => { let held = false; return {
      waitLock: () => { if (!lockFree) throw new Error('Lock timeout'); held = true; }, tryLock: () => { if (!lockFree) return false; held = true; return true; },
      hasLock: () => held, releaseLock: () => { held = false; } }; } },
    ContentService: { createTextOutput: t => ({ text: t, setMimeType() { return this; } }), MimeType: { JSON: 'JSON' } },
    DriveApp: {},
    ScriptApp: (() => { const trg = []; return { _triggers: trg, getProjectTriggers: () => trg.map(t => ({ _t: t, getHandlerFunction: () => t.fn })), deleteTrigger: x => { const i = trg.indexOf(x._t); if (i >= 0) trg.splice(i, 1); }, newTrigger: fn => { const t = { fn }; const b = { timeBased: () => b, everyMinutes: n => { t.min = n; return b; }, create: () => { trg.push(t); return t; } }; return b; } }; })()
  };
}

/** Round 95: fake Advanced Sheets service over a fakeSpreadsheet: Values.batchGet with UNFORMATTED_VALUE + SERIAL_NUMBER (Date cells → serial numbers of the local wall clock, trailing empty cells / rows trimmed like the API). counter.n = calls. */
function fakeSheetsService(ss, counter) {
  counter = counter || { n: 0 };
  const serial = d => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) - Date.UTC(1899, 11, 30)) / 86400000;
  const colNum = s => s.split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
  const svc = { Spreadsheets: { Values: { batchGet: (id, o) => {
    counter.n++;
    if (counter.fail) throw new Error(counter.fail);
    if (id !== 'fake-ss-id') throw new Error('bad id');
    if (o.valueRenderOption !== 'UNFORMATTED_VALUE' || o.dateTimeRenderOption !== 'SERIAL_NUMBER') throw new Error('bad render options');
    return { valueRanges: o.ranges.map(rg => {
      const m = /^'((?:[^']|'')+)'!A(\d+):([A-Z]+)$/.exec(rg); if (!m) throw new Error('bad range ' + rg);
      const sh = ss._sheets[m[1].replace(/''/g, "'")]; if (!sh) throw new Error('Unable to parse range: ' + rg);
      const w = colNum(m[3]), rows = sh._d.rows.slice(Number(m[2]) - 1).map(r => { const o2 = r.slice(0, w).map(v => (v instanceof Date ? serial(v) : v)); while (o2.length && (o2[o2.length - 1] === '' || o2[o2.length - 1] === undefined)) o2.pop(); return o2; });
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      return rows.length ? { range: rg, values: rows } : { range: rg };
    }) };
  } } } };
  svc._counter = counter; return svc;
}

module.exports = { fakeSheetsService, loadGs, loadNew, loadOld, J, test, runAll, fakeSpreadsheet, fakeEnv, OLD_REF };
