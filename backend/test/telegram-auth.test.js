'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { verifyTelegramInitData } = require('../server');

function makeInitData(botToken, user, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'test-query',
    user: JSON.stringify(user)
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + '=' + value)
    .join('\\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

test('Telegram initData accepts a valid signature and returns the Telegram user', () => {
  const token = 'test-token-never-used-in-production';
  const user = { id: 123456789, first_name: 'Alice' };
  const result = verifyTelegramInitData(makeInitData(token, user), token);
  assert.deepEqual(result, user);
});

test('Telegram initData rejects a signature made with another bot token', () => {
  const initData = makeInitData('first-test-token', { id: 123456789 });
  assert.equal(verifyTelegramInitData(initData, 'different-test-token'), null);
});

test('Telegram initData rejects expired authorization data', () => {
  const token = 'test-token-never-used-in-production';
  const expired = Math.floor(Date.now() / 1000) - 86401;
  assert.equal(verifyTelegramInitData(makeInitData(token, { id: 123456789 }, expired), token), null);
});

test('Telegram initData rejects missing or malformed data', () => {
  assert.equal(verifyTelegramInitData('', 'test-token'), null);
  assert.equal(verifyTelegramInitData('user=not-json&auth_date=abc&hash=bad', 'test-token'), null);
});
