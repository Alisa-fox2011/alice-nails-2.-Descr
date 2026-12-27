import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../worker.js";

const observedQueries = [];

function fakeDb(options = {}) {
  const weekly = Array.from({ length: 7 }, (_, weekday) => ({
    weekday, is_working: weekday < 5 ? 1 : 0,
    start_time: weekday < 5 ? "10:00" : null,
    end_time: weekday < 5 ? "18:00" : null
  }));
  return {
    async batch(statements) {
      observedQueries.push({ batch: statements.length });
      return statements.map(() => ({ success: true, meta: { changes: 1 } }));
    },
    prepare(sql) {
      return {
        bind(...args) {
          this.args = args;
          return this;
        },
        async first() {
          observedQueries.push({ sql, args: this.args || [] });
          if (sql.includes("INSERT INTO allowed_clients")) return null;
          if (sql.includes("SELECT id,duration_minutes FROM services")) return options.service || { id: 1, duration_minutes: 90 };
          if (sql.includes("SELECT is_allowed FROM allowed_clients")) return { is_allowed: 1 };
          if (sql.includes("INSERT INTO bookings")) return options.bookingResult || null;
          if (sql.includes("SELECT b.id,b.telegram_user_id,b.starts_at,s.name AS service_name FROM bookings")) return options.bookingForDecision || null;
          if (sql.includes("UPDATE bookings SET status=? WHERE id=? AND status='pending'")) return options.decisionResult || null;
          if (sql.includes("UPDATE bookings SET status='cancelled'")) return options.cancelledBooking || null;
          if (sql.includes("SELECT s.name FROM bookings")) return { name: "Маникюр" };
          if (sql.includes("UPDATE allowed_clients SET is_allowed")) {
            return {
              telegram_user_id: this.args?.[1],
              client_name: "Тестовый клиент",
              is_allowed: this.args?.[0],
              created_at: "2026-12-11"
            };
          }
          return null;
        },
        async all() {
          observedQueries.push({ sql, args: this.args || [] });
          if (sql.includes("FROM services WHERE is_active=1")) {
            return { results: [{ id: 1, name: "Маникюр", price_rub: 1200, duration_minutes: 90 }] };
          }
          if (sql.includes("FROM weekly_schedule")) return { results: weekly };
          if (sql.includes("exception_date>=date('now')")) return { results: Array.from({ length: 120 }, (_, i) => ({ exception_date: "2027-01-" + String((i % 28) + 1).padStart(2, "0"), is_working: 0, start_time: null, end_time: null, note: "" })) };
          if (sql.includes("FROM schedule_exceptions")) return { results: [] };
          if (sql.includes("FROM allowed_clients")) return { results: [{ telegram_user_id: "987654321", client_name: "Тестовый клиент", is_allowed: 1, created_at: "2026-12-11" }] };
          if (sql.includes("FROM bookings b JOIN services") && sql.includes("telegram_user_id=?")) return { results: options.myBookings || [] };
          if (sql.includes("FROM bookings")) return { results: options.bookings || [] };
          return { results: [] };
        }
      };
    }
  };
}
const env = () => ({ DB: fakeDb(), BOOKING_ENABLED: "false", ALLOWED_ORIGIN: "https://alisa-fox2011.github.io" });

function signedInitData(token, userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    signature: "test-ed25519-signature",
    user: JSON.stringify({ id: userId, first_name: "ALICE test" })
  });
  const check = [...params.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

test("health endpoint responds and applies the configured origin", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/health", {
    headers: { Origin: "https://alisa-fox2011.github.io" }
  }), env());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://alisa-fox2011.github.io");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await response.json(), { ok: true, service: "alice-nails-api" });
});

test("CORS does not grant browser access to an unapproved origin", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/health", {
    headers: { Origin: "https://untrusted.example" }
  }), env());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("CORS preflight does not reflect an unapproved origin", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    method: "OPTIONS",
    headers: {
      Origin: "https://untrusted.example",
      "Access-Control-Request-Method": "GET"
    }
  }), env());
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("public services expose only active service data", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/services"), env());
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.services[0].name, "Маникюр");
  assert.equal(data.services[0].price_rub, 1200);
});

test("availability returns schedule and keeps booking disabled", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=-180"), env());
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.bookingEnabled, false);
  assert.equal(data.weeklySchedule.length, 7);
  assert.deepEqual(data.exceptions, []);
  assert.deepEqual(data.busy, []);
});

test("availability booking lookup uses Moscow studio month bounds in UTC", async () => {
  observedQueries.length = 0;
  const winter = await worker.fetch(new Request("https://api.example/api/availability?month=2027-03&tzOffset=-60"), env());
  assert.equal(winter.status, 200);
  const winterBounds = observedQueries.find(q => q.sql.includes("FROM bookings")).args;
  observedQueries.length = 0;
  const otherZone = await worker.fetch(new Request("https://api.example/api/availability?month=2027-03&tzOffset=300"), env());
  assert.equal(otherZone.status, 200);
  const otherBounds = observedQueries.find(q => q.sql.includes("FROM bookings")).args;
  assert.deepEqual(winterBounds, ["2027-03-31T21:00:00.000Z", "2027-02-28T21:00:00.000Z"]);
  assert.deepEqual(otherBounds, winterBounds);
});

test("availability rejects malformed months and uses the studio timezone regardless of client offset", async () => {
  const badMonth = await worker.fetch(new Request("https://api.example/api/availability?month=2026-13&tzOffset=-180"), env());
  const badZone = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=9999"), env());
  assert.equal(badMonth.status, 400);
  assert.equal(badZone.status, 200);
  const arbitraryOffset = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=not-a-timezone"), env());
  assert.equal(arbitraryOffset.status, 200);
});

test("master overview is unavailable until Telegram credentials are configured", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview"), env());
  assert.equal(response.status, 503);
});

test("master authentication validates Telegram HMAC including the signature field", async () => {
  const token = "test-alice-bot-token";
  const initData = signedInitData(token, 123456789);
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": initData }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
});

test("master authentication rejects tampered and expired Telegram initData", async () => {
  const token = "test-alice-bot-token";
  const tampered = new URLSearchParams(signedInitData(token, 123456789));
  tampered.set("user", JSON.stringify({ id: 987654321, first_name: "Tampered" }));
  const credentials = {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  };
  const invalid = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": tampered.toString() }
  }), credentials);
  assert.equal(invalid.status, 401);

  const expired = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 123456789, Math.floor(Date.now() / 1000) - 90000) }
  }), credentials);
  assert.equal(expired.status, 401);
});

test("master authentication accepts an explicitly configured second administrator", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    ADMIN_TELEGRAM_USER_IDS: "987654321, 1122334455",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
});

test("master authentication rejects an account absent from the administrator allowlist", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 555555555) }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    ADMIN_TELEGRAM_USER_IDS: "987654321, 1122334455",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 403);
});

test("master overview returns all future exceptions and the client access list", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 123456789) }
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.exceptions.length, 120);
  assert.equal(data.clients[0].telegram_user_id, "987654321");
});

test("master authentication rejects a different Telegram account", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 403);
});

test("booking endpoint remains closed even for a POST request", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/bookings", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({})
  }), env());
  assert.equal(response.status, 423);
});

test("adding an existing client never re-enables access", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/clients", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 123456789)
    },
    body: JSON.stringify({ telegramUserId: "987654321", clientName: "Повторный клиент" })
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 409);
  const query = observedQueries.find(q => q.sql.includes("INSERT INTO allowed_clients"));
  assert.ok(query);
  assert.match(query.sql, /ON CONFLICT\(telegram_user_id\) DO NOTHING/);
  assert.doesNotMatch(query.sql, /DO UPDATE/);
});

test("changing a client's access requires the explicit authenticated PATCH route", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/clients/987654321", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 123456789)
    },
    body: JSON.stringify({ isAllowed: false })
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.client.is_allowed, 0);
  const query = observedQueries.find(q => q.sql.includes("UPDATE allowed_clients SET is_allowed"));
  assert.deepEqual(query.args, [0, "987654321"]);
});


test("master changes are validated then submitted as one authenticated D1 batch", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/changes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 123456789)
    },
    body: JSON.stringify({ operations: [
      { type: "weekly.set", weekday: 0, isWorking: true, startTime: "10:00", endTime: "18:00" },
      { type: "exception.set", date: "2027-01-02", isWorking: false, note: "Выходной" },
      { type: "client.add", telegramUserId: "987654321", clientName: "Тест" }
    ] })
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, changes: 3 });
  assert.deepEqual(observedQueries.filter(q => q.batch), [{ batch: 3 }]);
});

test("master changes reject invalid operations before sending any D1 batch", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/changes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 123456789)
    },
    body: JSON.stringify({ operations: [
      { type: "weekly.set", weekday: 8, isWorking: true, startTime: "10:00", endTime: "18:00" }
    ] })
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 400);
  assert.equal(observedQueries.some(q => q.batch), false);
});


test("control Telegram test message accepts numeric recipients from TELEGRAM_NOTIFICATION_USER_IDS", async (t) => {
  const token = "test-alice-bot-token";
  const sentPayloads = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    sentPayloads.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  });
  const response = await worker.fetch(new Request("https://api.example/api/admin/test-telegram", {
    method: "POST",
    headers: { "X-Telegram-Init-Data": signedInitData(token, 123456789) }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_NOTIFICATION_USER_IDS: "987654321, 1122334455",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: true, recipients: 2 });
  assert.deepEqual(sentPayloads.map(x => x.chat_id).sort(), ["1122334455", "987654321"]);
  assert.ok(sentPayloads.every(x => /контрольное сообщение/.test(x.text)));
});

test("notification-only Telegram IDs do not receive master access", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: {
      "X-Telegram-Init-Data": signedInitData(token, 987654321)
    }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_NOTIFICATION_USER_IDS: "987654321",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 403);
});


test("additional master Telegram ID is accepted from the private allowlist variable", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    method: "GET",
    headers: {
      "X-Telegram-Init-Data": signedInitData(token, 246813579)
    }
  }), {
    ...env(),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    ADMIN_TELEGRAM_USER_IDS: "246813579",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
});


test("any authenticated Telegram client can book without the master client allowlist", async (t) => {
  const notifications = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => { notifications.push(JSON.parse(options.body)); return new Response(JSON.stringify({ ok: true }), { status: 200 }); });
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const startsAt = new Date(Date.UTC(2099, 0, 5, 10, 0, 0, 0)).toISOString();
  const end = new Date(Date.parse(startsAt) + 90 * 60000).toISOString();
  const result = { id: "booking-test", starts_at: startsAt, ends_at: end, status: "pending" };
  const response = await worker.fetch(new Request("https://api.example/api/bookings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 987654321)
    },
    body: JSON.stringify({
      serviceId: 1, name: "Тестовый клиент", phone: "123456789",
      startsAt, tzOffset: 0
    })
  }), {
    DB: fakeDb({ bookingResult: result }),
    BOOKING_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_NOTIFICATION_USER_IDS: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { booking: result, notificationSent: true });
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].chat_id, "123456789");
  const insert = observedQueries.find(q => q.sql.includes("INSERT INTO bookings"));
  assert.ok(insert, "booking must be created with one INSERT statement");
  assert.doesNotMatch(insert.sql, /allowed_clients/);
  assert.match(insert.sql, /FROM services WHERE id=\? AND is_active=1 AND duration_minutes=\?/);
  assert.match(insert.sql, /FROM schedule_exceptions/);
  assert.match(insert.sql, /FROM weekly_schedule/);
  assert.match(insert.sql, /NOT EXISTS\(SELECT 1 FROM schedule_exceptions/);
  assert.match(insert.sql, /NOT EXISTS\(SELECT 1 FROM bookings WHERE status IN/);
  assert.deepEqual(insert.args.slice(7, 9), [1, 90]);
  assert.equal(insert.args[9], "2099-01-05");
  assert.equal(insert.args[10], "13:00");
  assert.equal(insert.args[11], "14:30");
});

test("booking uses the studio timezone and ignores missing or invalid client offsets", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const token = "test-alice-bot-token";
  const startsAt = new Date(Date.UTC(2099, 0, 5, 10, 0, 0, 0)).toISOString();
  const end = new Date(Date.parse(startsAt) + 90 * 60000).toISOString();
  const result = { id: "booking-test", starts_at: startsAt, ends_at: end, status: "pending" };
  const headers = {
    "Content-Type": "application/json",
    "X-Telegram-Init-Data": signedInitData(token, 987654321)
  };
  for (const tzOffset of [undefined, 900, -900, 1.5, 0]) {
    observedQueries.length = 0;
    const body = { serviceId: 1, name: "Тест", phone: "1234567", startsAt };
    if (tzOffset !== undefined) body.tzOffset = tzOffset;
    const response = await worker.fetch(new Request("https://api.example/api/bookings", {
      method: "POST", headers, body: JSON.stringify(body)
    }), {
      DB: fakeDb({ bookingResult: result }), BOOKING_ENABLED: "true",
      TELEGRAM_BOT_TOKEN: token, TELEGRAM_INIT_DATA_MAX_AGE: "3600"
    });
    assert.equal(response.status, 201);
    const insert = observedQueries.find(q => q.sql?.includes("INSERT INTO bookings"));
    assert.ok(insert);
    assert.equal(insert.args[9], "2099-01-05");
    assert.equal(insert.args[10], "13:00");
    assert.equal(insert.args[11], "14:30");
  }
});

test("booking returns conflict when the atomic schedule or overlap guard rejects the slot", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const startsAt = new Date(Date.UTC(2099, 0, 5, 10, 0, 0, 0)).toISOString();
  const response = await worker.fetch(new Request("https://api.example/api/bookings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 987654321)
    },
    body: JSON.stringify({
      serviceId: 1, name: "Тестовый клиент", phone: "123456789",
      startsAt, tzOffset: 0
    })
  }), {
    DB: fakeDb({ bookingResult: null }),
    BOOKING_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 409);
  const data = await response.json();
  assert.match(data.error, /недоступно|занято/i);
});


test("booking cancellation is limited to the authenticated client and notifies the master", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/bookings/booking-123", {
    method: "DELETE",
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(),
    DB: fakeDb({ cancelledBooking: { id: "booking-123", client_name: "Тестовый клиент", starts_at: "2099-01-05T10:00:00.000Z" } }),
    TELEGRAM_BOT_TOKEN: token,
    ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_NOTIFICATION_USER_IDS: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, booking: { id: "booking-123", status: "cancelled" }, notificationSent: true });
  const update = observedQueries.find(q => q.sql.includes("UPDATE bookings SET status='cancelled'"));
  assert.deepEqual(update.args, ["booking-123", "987654321"]);
  assert.equal(calls.length, 1);
  assert.ok(calls.every(x => x.url.includes("api.telegram.org/bot")));
  assert.equal(calls[0].body.chat_id, "123456789");
});

test("booking cancellation rejects a request without valid Telegram initData", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/bookings/booking-123", {
    method: "DELETE"
  }), { ...env(), TELEGRAM_BOT_TOKEN: "test-alice-bot-token" });
  assert.equal(response.status, 401);
});


test("authenticated client can retrieve only their own active bookings", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/my-bookings", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { bookings: [] });
  const query = observedQueries.find(q => q.sql.includes("FROM bookings b JOIN services"));
  assert.deepEqual(query.args, ["987654321"]);
});


test("master can confirm a pending booking and notify its Telegram client", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/bookings/booking-123", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": signedInitData(token, 123456789) },
    body: JSON.stringify({ decision: "confirm" })
  }), {
    ...env(), DB: fakeDb({
      bookingForDecision: { id: "booking-123", telegram_user_id: "987654321", starts_at: "2099-01-05T10:00:00.000Z", service_name: "Маникюр" },
      decisionResult: { id: "booking-123", status: "confirmed" }
    }),
    TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789", TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, booking: { id: "booking-123", status: "confirmed" }, notificationSent: true });
  const update = observedQueries.find(q => q.sql.includes("UPDATE bookings SET status=? WHERE id=? AND status='pending'"));
  assert.deepEqual(update.args, ["confirmed", "booking-123"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].chat_id, "987654321");
  assert.match(calls[0].text, /подтверждена/);
});

test("master can reject a pending booking and notify its Telegram client", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    calls.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/bookings/booking-456", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": signedInitData(token, 123456789) },
    body: JSON.stringify({ decision: "reject" })
  }), {
    ...env(), DB: fakeDb({
      bookingForDecision: { id: "booking-456", telegram_user_id: "987654321", starts_at: "2099-01-05T10:00:00.000Z", service_name: "Маникюр" },
      decisionResult: { id: "booking-456", status: "rejected" }
    }),
    TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789", TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, booking: { id: "booking-456", status: "rejected" }, notificationSent: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].chat_id, "987654321");
  assert.match(calls[0].text, /не смог подтвердить/);
});

test("a booking decision cannot be applied twice", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/bookings/booking-123", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": signedInitData(token, 123456789) },
    body: JSON.stringify({ decision: "confirm" })
  }), {
    ...env(), DB: fakeDb({
      bookingForDecision: { id: "booking-123", telegram_user_id: "987654321", starts_at: "2099-01-05T10:00:00.000Z", service_name: "Маникюр" },
      decisionResult: null
    }),
    TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789", TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 409);
});

test("invalid booking decisions are rejected before updating D1", async () => {
  observedQueries.length = 0;
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/bookings/booking-123", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": signedInitData(token, 123456789) },
    body: JSON.stringify({ decision: "cancel" })
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789", TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 400);
  assert.equal(observedQueries.some(q => q.sql?.includes("UPDATE bookings SET status=?")), false);
});

test("client booking history includes rejected requests", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/my-bookings", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(), DB: fakeDb({ myBookings: [{ id: "booking-123", status: "rejected", service_name: "Маникюр" }] }),
    TELEGRAM_BOT_TOKEN: token, TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.bookings[0].status, "rejected");
  const query = observedQueries.find(q => q.sql?.includes("FROM bookings b JOIN services") && q.sql.includes("telegram_user_id=?"));
  assert.match(query.sql, /'rejected'/);
});

test("master overview includes active bookings for the master workspace", async () => {
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": signedInitData(token, 123456789) }
  }), {
    ...env(), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(data.bookings));
});

test("booking reports failed master notification delivery without exposing it as sent", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ ok: false }), { status: 500 }));
  const token = "test-alice-bot-token";
  const startsAt = new Date(Date.UTC(2099, 0, 5, 10, 0, 0, 0)).toISOString();
  const end = new Date(Date.parse(startsAt) + 90 * 60000).toISOString();
  const result = { id: "booking-notify-fail", starts_at: startsAt, ends_at: end, status: "pending" };
  const response = await worker.fetch(new Request("https://api.example/api/bookings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": signedInitData(token, 987654321)
    },
    body: JSON.stringify({ serviceId: 1, name: "Тестовый клиент", phone: "123456789", startsAt })
  }), {
    DB: fakeDb({ bookingResult: result }),
    BOOKING_ENABLED: "true",
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_NOTIFICATION_USER_IDS: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { booking: result, notificationSent: false });
});


test("booking cancellation reports failed master notification delivery", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Telegram unavailable"); });
  const token = "test-alice-bot-token";
  const response = await worker.fetch(new Request("https://api.example/api/bookings/booking-notify-fail", {
    method: "DELETE",
    headers: { "X-Telegram-Init-Data": signedInitData(token, 987654321) }
  }), {
    ...env(),
    DB: fakeDb({ cancelledBooking: { id: "booking-notify-fail", client_name: "Тестовый клиент", starts_at: "2099-01-05T10:00:00.000Z" } }),
    TELEGRAM_BOT_TOKEN: token,
    TELEGRAM_NOTIFICATION_USER_IDS: "123456789",
    TELEGRAM_INIT_DATA_MAX_AGE: "3600"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, booking: { id: "booking-notify-fail", status: "cancelled" }, notificationSent: false });
});

