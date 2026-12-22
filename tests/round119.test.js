// Round 119: one-time test of reading the public review pages.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadGs, test } = require('./lib');
const R = f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8');
const load = extra => loadGs([R('Code.gs'), R('app.gs'), R('reviews.gs')], extra);
test('round119: robots.txt rules (longest wins, only *)', () => {
  const E = load().ex, t = 'User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /tours/\nAllow: /tours/Bacalar/\nDisallow: /*?sort=\n';
  assert.strictEqual(E.rvRobotsOk_(t, '/tours/x'), false); assert.strictEqual(E.rvRobotsOk_(t, '/tours/Bacalar/a'), true);
  assert.strictEqual(E.rvRobotsOk_(t, '/a?sort=1'), false); assert.strictEqual(E.rvRobotsOk_(t, '/'), true); assert.strictEqual(E.rvRobotsOk_('', '/'), true);
});
test('round119: page inspection (reviews in JSON-LD, block detection)', () => {
  const E = load().ex, h = '<script type="application/ld+json">{"@type":"Product","review":[{"@type":"Review","datePublished":"2026-12-01T10:00","reviewRating":{"ratingValue":5}},{"@type":"Review","datePublished":"2026-11-01"}]}</script>';
  const x = E.rvInspect_(200, h); assert.deepStrictEqual([x.n, x.stars, x.last, x.bloqueo], [2, 1, '2026-12-01', '']);
  assert.ok(E.rvInspect_(403, '').bloqueo); assert.ok(E.rvInspect_(200, '<title>Just a moment...</title>').bloqueo);
});
test('round119: guard is set before any read, wired in rebuildPrep_', () => {
  const s = R('reviews.gs'); assert.ok(s.indexOf("setProperty('MIG_R119_RV'") < s.indexOf('UrlFetchApp.fetch'));
  assert.ok(/typeof reviewsPrueba20261222_ === 'function'/.test(R('Code.gs')));
});
