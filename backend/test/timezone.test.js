'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { getZonedParts } = require('../server');

test('converts an appointment instant into the configured studio timezone', () => {
  const result = getZonedParts(new Date('2026-12-03T09:30:00.000Z'), 'Europe/Moscow');
  assert.deepEqual(result, {
    date: '2026-12-03',
    time: '12:30',
    weekday: 4
  });
});

test('uses the studio local date around UTC midnight', () => {
  const result = getZonedParts(new Date('2026-12-02T22:30:00.000Z'), 'Europe/Moscow');
  assert.equal(result.date, '2026-12-03');
  assert.equal(result.weekday, 4);
});
