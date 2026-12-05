'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { app } = require('../server');

test('customer booking stays closed unless explicitly enabled', async () => {
  const previous = process.env.BOOKING_ENABLED;
  delete process.env.BOOKING_ENABLED; // Unset must mean closed.

  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    });

    assert.equal(response.status, 423);
    assert.deepEqual(await response.json(), {
      error: 'Онлайн-запись временно закрыта.'
    });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.BOOKING_ENABLED;
    else process.env.BOOKING_ENABLED = previous;
  }
});
