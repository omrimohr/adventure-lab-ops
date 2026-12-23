// Round 136: the mail reader (separate Apps Script project). All mails here are INVENTED.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadGs, J, test } = require('./lib');
const src = fs.readFileSync(path.join(__dirname, '..', 'reviews-lector/Code.gs'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'reviews-lector/appsscript.json'), 'utf8'));
const load = extra => loadGs([src], extra);
const L = load().ex;

const VI = '<style>x</style><table><tr><td class="section_spacing_bottom_lg align_left h2">Sunrise Paddle &amp; Coffee</td></tr><tr><td class="body align_left">Magical morning</td></tr><tr><td class="align_left secondary_text">Tripadvisor Review</td></tr><tr><td class="body_01_ta tc_black_ta">5.0</td></tr>' +
  '<tr><td class="body align_left">Good</td></tr><tr><td class="align_left secondary_text">Viator Review</td></tr><tr><td class="body_01_ta tc_black_ta">4.0</td></tr></table>';
const GY_S = 'You have a new review on GetYourGuide - 121547 (123456789)';
const GY = '<p>You have a new review for your product <strong>Shared Sailing Tour</strong>.</p><div class="supplier_rating"><img alt="5 stars"><table><tr><td>Invented text, we loved it.</td></tr></table></div><a>Reply to review</a>';
const GO = 'Great job, you got a new 5-star review\n\nRead review <https://business.google.com/n/123/reviews/AbC_d-9?hl=en>\n\nZoe Inventada\n\nLovely invented review\nin two lines.\n\nReply to review <https://example.com>';

test('lector: Viator / TripAdvisor mail — one row per review under its tour', () => {
  const r = J(L.parseViator(VI));
  assert.deepStrictEqual(r.map(x => [x.sitio, x.tour, x.titulo, x.estrellas]), [['TA', 'Sunrise Paddle & Coffee', 'Magical morning', '5'], ['VI', 'Sunrise Paddle & Coffee', 'Good', '4']]);
  assert.deepStrictEqual(J(L.parseViator('<p>nothing</p>')), []);
});
test('lector: GetYourGuide mail — tour, stars, text, reference; unfavourable = 1-2 without text; other mails ignored', () => {
  const r = J(L.parseGyg(GY_S, GY))[0];
  assert.deepStrictEqual([r.sitio, r.tour, r.estrellas, r.texto, r.ref], ['GY', 'Shared Sailing Tour', '5', 'Invented text, we loved it.', '123456789']);
  const bad = J(L.parseGyg(GY_S + '', '<p>You have a new review for your product <strong>Shared Sailing Tour</strong>.</p><p>You received an unfavorable review.</p><a>Reply to review</a>'))[0];
  assert.deepStrictEqual([bad.estrellas, bad.texto], ['1-2', '']);
  assert.deepStrictEqual(J(L.parseGyg('Your booking', GY)), []);
});
test('lector: Google mail — author, stars, text, reference; several reviews; photo mails ignored', () => {
  const r = J(L.parseGoogle('Zoe Inventada left a review for Adventure Lab', GO))[0];
  assert.deepStrictEqual([r.sitio, r.estrellas, r.autor, r.texto, r.ref], ['GO', '5', 'Zoe Inventada', 'Lovely invented review in two lines.', 'AbC_d-9']);
  assert.strictEqual(J(L.parseGoogle('You got 3 new reviews', ''))[0].titulo, 'varias');
  assert.deepStrictEqual(J(L.parseGoogle('Your new photo is live', 'Nice photo')), []);
});
test('lector: safe cells, Cancún time, night pause, sender check', () => {
  assert.strictEqual(L.rlSafe_('=1+1'), "'=1+1");
  assert.strictEqual(L.rlFecha_(Date.parse('2026-12-10T02:30:00Z')), '2026-12-09 21:30');
  assert.strictEqual(L.rlNoche_(Date.parse('2026-12-10T04:30:00Z')), true); assert.strictEqual(L.rlNoche_(Date.parse('2026-12-10T12:00:00Z')), false);
  assert.strictEqual(L.rlFrom_('Viator <A@B.com>'), 'a@b.com');
});
test('lector: leerCorreos appends new reviews once, skips what is not a review, never changes mail', () => {
  const sheet = { rows: [], appendRow: r => sheet.rows.push(r), setFrozenRows: () => {}, getLastRow: () => sheet.rows.length,
    getRange: (r, c, n, w) => ({ getValues: () => sheet.rows.slice(r - 1, r - 1 + n).map(x => x.slice()), setValues: v => v.forEach((x, i) => { sheet.rows[r - 1 + i] = x; }), setNumberFormat: () => {} }) };
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  const msg = (id, from, subject, mime, body) => ({ id, internalDate: String(Date.parse('2026-12-10T18:00:00Z')), payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }], mimeType: 'multipart/alternative', parts: [{ mimeType: mime, body: { data: b64(body) } }] } });
  const mails = { a: msg('a', 'do-not-reply@notification.getyourguide.com', GY_S, 'text/html', GY), b: msg('b', 'do-not-reply@notification.getyourguide.com', 'Your booking', 'text/html', '<p>x</p>'), c: msg('c', 'stranger@example.com', GY_S, 'text/html', GY) };
  let opened = 0, made = false;
  const props = {};
  const G = load({
    Utilities: { base64DecodeWebSafe: s => Buffer.from(s, 'base64'), newBlob: b => ({ getDataAsString: () => Buffer.from(b).toString('utf8') }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: n => (n === 'Reviews correo' && made ? sheet : null), insertSheet: () => { made = true; return sheet; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    Gmail: { Users: { Messages: { list: () => ({ messages: Object.keys(mails).map(id => ({ id })) }), get: (u, id) => { opened++; return mails[id]; } } } },
    Date: class extends Date { static now() { return Date.parse('2026-12-10T19:00:00Z'); } }
  });
  assert.deepStrictEqual(J(G.ex.leerCorreos ? G.ex.leerCorreos() : G.get('leerCorreos')()), { ok: true, added: 1 });
  assert.strictEqual(sheet.rows.length, 2); assert.strictEqual(sheet.rows[1][3], 'GY'); assert.strictEqual(sheet.rows[1][10], '');
  opened = 0; assert.strictEqual(G.get('leerCorreos')().added, 0); assert.strictEqual(opened, 0, 'known mails are not opened again');
});
test('lector: read-only Gmail scope, no sending / labelling / deleting calls', () => {
  const s = JSON.stringify(manifest.oauthScopes);
  assert.ok(/gmail\.readonly/.test(s) && !/gmail\.(modify|send|compose)|mail\.google\.com/.test(s));
  assert.ok(!/\.(send|trash|modify|remove|insert|batchModify|batchDelete)\s*\(\s*['{]?me|GmailApp|MailApp/.test(src));
});
