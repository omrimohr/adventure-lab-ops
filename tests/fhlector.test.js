// FH lector: only whitelisted read paths are allowed.
const assert = require('assert'); const { test } = require('./lib');
const L = require('../fh-lector/Code.gs');
test('fh-lector: read whitelist', () => {
  ['manifest/v2/availabilities/date/2026-12-19/', 'availabilities/2098129933/', 'bookings/395463163/', 'availabilities/-66234931/bookings/', 'bookings/38a45658-bf67-4fc5-b0a5-a91bf2db1e69/', 'items/258806/', 'items/274513/availabilities/-50044994/crew-members/'].forEach(p => assert(L.pathOk_(p), p));
  ['bookings/1/cancel/', 'bookings/38a45658-bf67-4fc5-b0a5-a91bf2db1e69/cancel/', 'availabilities/1/bookings/2/', 'bookings/1/refund/', 'users/', '/bookings/1/', 'bookings/1/?x=1', 'items/../users/', 'bookings/1/update/', 'items/1/availabilities/2/crew-members/1/delete/', ''].forEach(p => assert(!L.pathOk_(p), p));
});
test('fh-lector: cookie jar', () => {
  const resp = { getAllHeaders: () => ({ 'Set-Cookie': ['csrftoken=abc; Path=/', 'sessionid=s1; HttpOnly'] }) };
  const j = L.mergeCookies_('a=1; csrftoken=old', resp);
  assert.strictEqual(L.cookieVal_(j, 'csrftoken'), 'abc'); assert.strictEqual(L.cookieVal_(j, 'sessionid'), 's1'); assert.strictEqual(L.cookieVal_(j, 'a'), '1');
});
test('fh-lector: 2FA detection ignores field names', () => {
  const base = '{"login_form":{"all":[],"shortname":["Please enter your company shortname."],"username":[],"email":[],"password":[],"otp_code":[],"mfa_channel":[],"remember_device":[]},"status":400}';
  assert.strictEqual(L.dosPasos_(base), false);
  assert.strictEqual(L.dosPasos_('{"login_form":{"otp_code":["Enter the code"]}}'), true);
  assert.strictEqual(L.dosPasos_('{"mfa_required":true}'), true);
});
