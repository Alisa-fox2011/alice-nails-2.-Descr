import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createHmac } from "node:crypto";
import worker from "../worker.staging.js";

function makeDb() {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const call = { sql, values: [] };
      calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async all() {
          if (sql.includes("FROM weekly_schedule")) {
            return { results: Array.from({ length: 7 }, (_, weekday) => ({
              weekday, is_working: 0, start_time: null, end_time: null
            })) };
          }
          return { results: [] };
        },
        async first() { return null; },
        async run() { return { success: true }; }
      };
      return statement;
    }
  };
}

const env = (DB = makeDb()) => ({
  DB,
  ALLOWED_ORIGIN: "https://alisa-fox2011.github.io",
  BOOKING_ENABLED: "false"
});

async function request(path, { method = "GET", headers = {}, body } = {}, bindings = env()) {
  const req = new Request("https://alice-staging.test" + path, {
    method,
    headers: new Headers(headers),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return worker.fetch(req, bindings);
}

test("health endpoint responds without touching the database", async () => {
  const DB = makeDb();
  const response = await request("/api/health", {}, env(DB));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, service: "alice-nails-api" });
  assert.equal(DB.calls.length, 0);
});

test("services endpoint returns the active service list from D1", async () => {
  const DB = makeDb();
  const response = await request("/api/services", {}, env(DB));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { services: [] });
  assert.match(DB.calls[0].sql, /FROM services WHERE is_active=1/);
});

test("availability rejects an invalid month before querying D1", async () => {
  const DB = makeDb();
  const response = await request("/api/availability?month=2026-13", {}, env(DB));
  assert.equal(response.status, 400);
  assert.equal(DB.calls.length, 0);
});

test("availability returns weekly schedule, exceptions and busy intervals", async () => {
  const DB = makeDb();
  const response = await request("/api/availability?month=2026-12", {}, env(DB));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.bookingEnabled, false);
  assert.equal(payload.weeklySchedule.length, 7);
  assert.deepEqual(payload.exceptions, []);
  assert.deepEqual(payload.busy, []);
  assert.equal(DB.calls.length, 3);
});

test("booking endpoint stays closed when staging flag is false", async () => {
  const DB = makeDb();
  const response = await request("/api/bookings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: { serviceId: 1, name: "Тест", phone: "+70000000000", startsAt: "2030-01-01T10:00:00.000Z" }
  }, env(DB));
  assert.equal(response.status, 423);
  assert.match((await response.json()).error, /закрыта/i);
  assert.equal(DB.calls.length, 0);
});

test("admin API refuses access when Telegram credentials are not configured", async () => {
  const response = await request("/api/admin/overview");
  assert.equal(response.status, 503);
});

test("CORS is granted only to the configured site origin", async () => {
  const allowed = await request("/api/health", {
    headers: { Origin: "https://alisa-fox2011.github.io" }
  });
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://alisa-fox2011.github.io");

  const denied = await request("/api/health", {
    headers: { Origin: "https://example.invalid" }
  });
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
});

test("preflight responds with 204 and no-store headers", async () => {
  const response = await request("/api/health", {
    method: "OPTIONS",
    headers: { Origin: "https://alisa-fox2011.github.io" }
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("current approved UI integration preview keeps booking disabled and script valid", () => {
  const html = readFileSync(new URL("../../staging/current-ui-integration-preview.html", import.meta.url), "utf8");
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(script => script.trim());
  assert.equal(scripts.length, 1, "expected one application script");
  assert.doesNotThrow(() => new vm.Script(scripts[0]), "application JavaScript must parse");
  for (const id of ["clientPhone", "adminBookings", "adminClients", "allowedClientId"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /alice-nails-api-staging\.cmarikovaleksandr\.workers\.dev/);
  assert.match(html, /bookingEnabled=false/);
  assert.doesNotMatch(html, /alice-nails-api\.cmarikovaleksandr\.workers\.dev/);
  assert.doesNotMatch(html, /id="reset"/, "local-only reset must not be shown in connected admin UI");
});


function signedTelegramInitData(token, userId, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: "AAEAAExample",
    user: JSON.stringify({ id: userId, first_name: "Test" })
  });
  const check = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

test("admin API rejects a tampered Telegram initData before querying D1", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const initData = signedTelegramInitData(token, 123456);
  const tampered = initData.replace("first_name%22%3A%22Test", "first_name%22%3A%22Evil");
  const response = await request("/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": tampered }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 401);
  assert.equal(DB.calls.length, 0);
});

test("admin API rejects a valid Telegram user who is not the configured master", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const initData = await signedTelegramInitData(token, 123456);
  const response = await request("/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": initData }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "654321" });
  assert.equal(response.status, 403);
  assert.equal(DB.calls.length, 0);
});

test("admin API validates weekly hours before writing to D1", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const initData = await signedTelegramInitData(token, 123456);
  const response = await request("/api/admin/weekly-schedule/1", {
    method: "PUT",
    headers: { "X-Telegram-Init-Data": initData },
    body: { isWorking: true, startTime: "18:00", endTime: "10:00" }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 400);
  assert.equal(DB.calls.length, 0);
});

test("admin API rejects stale Telegram initData", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const initData = await signedTelegramInitData(token, 123456, Math.floor(Date.now() / 1000) - 90000);
  const response = await request("/api/admin/overview", {
    headers: { "X-Telegram-Init-Data": initData }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 401);
  assert.equal(DB.calls.length, 0);
});


test("admin cannot confirm a booking that overlaps another active booking", async () => {
  const calls = [];
  const DB = {
    calls,
    prepare(sql) {
      const call = { sql, values: [] };
      calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("SELECT id FROM bookings WHERE id=?")) return { id: "11111111-1111-4111-8111-111111111111" };
          if (sql.includes("UPDATE bookings SET status=?")) return null;
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true }; }
      };
      return statement;
    }
  };
  const token = "test-bot-token";
  const initData = signedTelegramInitData(token, 123456);
  const response = await request("/api/admin/bookings/11111111-1111-4111-8111-111111111111", {
    method: "PATCH",
    headers: { "X-Telegram-Init-Data": initData },
    body: { status: "confirmed" }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /занято/i);
  const update = calls.find(call => call.sql.includes("UPDATE bookings SET status=?"));
  assert.ok(update, "expected conditional status update");
  assert.match(update.sql, /NOT EXISTS/);
  assert.match(update.sql, /other\.starts_at<bookings\.ends_at/);
});


test("booking is atomically paired with a durable notification outbox item", async () => {
  const calls = [];
  let bookingCreated = false;
  const DB = {
    calls,
    prepare(sql) {
      const call = { sql, values: [] }; calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("FROM allowed_clients")) return { is_allowed: 1 };
          if (sql.includes("FROM services WHERE id=?")) return { id: 1, name: "Маникюр", duration_minutes: 60 };
          if (sql.includes("FROM schedule_exceptions")) return null;
          if (sql.includes("FROM weekly_schedule")) return { is_working: 1, start_time: "00:00", end_time: "23:59" };
          if (sql.includes("FROM bookings WHERE id=?")) return bookingCreated ? {
            id: call.values[0], starts_at: "2035-01-01T09:00:00.000Z",
            ends_at: "2035-01-01T10:00:00.000Z", status: "pending"
          } : null;
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true }; }
      };
      return statement;
    },
    async batch(statements) {
      assert.equal(statements.length, 2, "booking and notification must be one D1 batch");
      bookingCreated = true;
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    }
  };
  const token = "test-bot-token";
  const initData = signedTelegramInitData(token, 987654);
  const date = new Date(Date.now() + 5 * 86400000);
  date.setUTCHours(9, 0, 0, 0);
  const response = await request("/api/bookings", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
    body: { serviceId: 1, name: "Тестовый клиент", phone: "+70000000000", startsAt: date.toISOString() }
  }, { ...env(DB), BOOKING_ENABLED: "true", TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.notification, "queued");
  assert.equal(payload.booking.status, "pending");
  assert.ok(calls.some(call => call.sql.includes("INSERT INTO notification_outbox")));
});

test("booking refuses to open when the master notification recipient is not configured", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const response = await request("/api/bookings", {
    method: "POST",
    headers: { "X-Telegram-Init-Data": signedTelegramInitData(token, 987654) },
    body: { serviceId: 1, name: "Тестовый клиент", phone: "+70000000000", startsAt: "2035-01-01T09:00:00.000Z" }
  }, { ...env(DB), BOOKING_ENABLED: "true", TELEGRAM_BOT_TOKEN: token });
  assert.equal(response.status, 503);
  assert.equal(DB.calls.length, 0);
});

test("scheduled outbox sends queued Telegram messages and marks them sent", async () => {
  const calls = [];
  let claimed = false;
  const DB = {
    prepare(sql) {
      const call = { sql, values: [] }; calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("UPDATE notification_outbox SET status='sending'")) {
            if (claimed) return null;
            claimed = true;
            return { id: "outbox-1", recipient_telegram_id: "123456", message_text: "Новая заявка", attempts: 1 };
          }
          return null;
        },
        async run() { return { success: true }; }
      };
      return statement;
    }
  };
  const originalFetch = globalThis.fetch;
  let sentPayload;
  globalThis.fetch = async (url, options) => {
    assert.match(String(url), /api\.telegram\.org\/bot/);
    sentPayload = JSON.parse(options.body);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
  };
  try {
    let scheduledPromise;
    worker.scheduled({}, { DB, TELEGRAM_BOT_TOKEN: "test-bot-token", ADMIN_TELEGRAM_USER_ID: "123456" }, {
      waitUntil(promise) { scheduledPromise = promise; }
    });
    await scheduledPromise;
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(sentPayload.chat_id, "123456");
  assert.equal(sentPayload.text, "Новая заявка");
  assert.ok(calls.some(call => call.sql.includes("SET status='sent'")));
});

test("staging schema defines a durable, unique outbox per booking", () => {
  const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS notification_outbox/);
  assert.match(schema, /booking_id TEXT NOT NULL UNIQUE REFERENCES bookings\(id\)/);
  assert.match(schema, /CHECK\(status IN\('pending','sending','sent','dead'\)\)/);
  const config = readFileSync(new URL("../wrangler.staging.toml", import.meta.url), "utf8");
  assert.match(config, /crons = \["\* \* \* \* \*"\]/);
  assert.match(config, /BOOKING_ENABLED = "false"/);
});


test("scheduled outbox schedules a retry when Telegram delivery fails", async () => {
  const calls = [];
  let claimed = false;
  const DB = {
    prepare(sql) {
      const call = { sql, values: [] }; calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("UPDATE notification_outbox SET status='sending'")) {
            if (claimed) return null;
            claimed = true;
            return { id: "outbox-retry", recipient_telegram_id: "123456", message_text: "Новая заявка", attempts: 2 };
          }
          return null;
        },
        async run() { return { success: true }; }
      };
      return statement;
    }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, description: "temporary failure" }), { status: 503 });
  try {
    let scheduledPromise;
    worker.scheduled({}, { DB, TELEGRAM_BOT_TOKEN: "test-bot-token", ADMIN_TELEGRAM_USER_ID: "123456" }, {
      waitUntil(promise) { scheduledPromise = promise; }
    });
    await scheduledPromise;
  } finally { globalThis.fetch = originalFetch; }
  const retry = calls.find(call => call.sql.includes("UPDATE notification_outbox SET status=?"));
  assert.ok(retry, "failed delivery must update the queue item");
  assert.deepEqual(retry.values.slice(0, 3), ["pending", "+60 seconds", "Telegram delivery failed (HTTP 503)"]);
  assert.equal(retry.values[3], "outbox-retry");
});


test("booking collision is rejected and the atomic outbox insert affects zero rows", async () => {
  const calls = [];
  let batchSql = [];
  const DB = {
    prepare(sql) {
      const call = { sql, values: [] }; calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("FROM allowed_clients")) return { is_allowed: 1 };
          if (sql.includes("FROM services WHERE id=?")) return { id: 1, name: "Маникюр", duration_minutes: 60 };
          if (sql.includes("FROM schedule_exceptions")) return null;
          if (sql.includes("FROM weekly_schedule")) return { is_working: 1, start_time: "00:00", end_time: "23:59" };
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true }; }
      };
      return statement;
    },
    async batch(statements) {
      batchSql = statements.map(statement => calls.find(call => call.sql && call.sql.includes("INSERT INTO notification_outbox"))?.sql || "");
      assert.equal(statements.length, 2, "booking and outbox insert must be one atomic batch");
      return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
    }
  };
  const token = "test-bot-token";
  const date = new Date(Date.now() + 5 * 86400000);
  date.setUTCHours(9, 0, 0, 0);
  const response = await request("/api/bookings", {
    method: "POST",
    headers: { "X-Telegram-Init-Data": signedTelegramInitData(token, 987654) },
    body: { serviceId: 1, name: "Тестовый клиент", phone: "+70000000000", startsAt: date.toISOString() }
  }, { ...env(DB), BOOKING_ENABLED: "true", TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /занято/i);
  const bookingInsert = calls.find(call => call.sql.includes("INSERT INTO bookings"));
  const outboxInsert = calls.find(call => call.sql.includes("INSERT INTO notification_outbox"));
  assert.ok(bookingInsert && outboxInsert, "both statements must be prepared for one atomic D1 batch");
  assert.match(outboxInsert.sql, /FROM bookings WHERE id=\?/);
  assert.equal(outboxInsert.values[3], bookingInsert.values[0], "outbox row must reference only the booking inserted by the first statement");
  assert.equal(outboxInsert.values[3], bookingInsert.values[0]);
});


test("admin API rejects an impossible calendar date before writing to D1", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const response = await request("/api/admin/exceptions/2026-02-31", {
    method: "PUT",
    headers: { "X-Telegram-Init-Data": signedTelegramInitData(token, 123456) },
    body: { isWorking: false, startTime: null, endTime: null, note: "Проверка" }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 400);
  assert.equal(DB.calls.length, 0);
});

test("admin API rejects invalid service duration before inserting", async () => {
  const DB = makeDb();
  const token = "test-bot-token";
  const response = await request("/api/admin/services", {
    method: "POST",
    headers: { "X-Telegram-Init-Data": signedTelegramInitData(token, 123456) },
    body: { name: "Маникюр", priceRub: 1000, durationMinutes: 5 }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 400);
  assert.equal(DB.calls.length, 0);
});

test("admin cannot delete a service that is referenced by an existing booking", async () => {
  const calls = [];
  const DB = {
    calls,
    prepare(sql) {
      const call = { sql, values: [] };
      calls.push(call);
      const statement = {
        bind(...values) { call.values = values; return statement; },
        async first() {
          if (sql.includes("SELECT 1 FROM bookings WHERE service_id=?")) return { 1: 1 };
          return null;
        },
        async all() { return { results: [] }; },
        async run() { return { success: true }; }
      };
      return statement;
    }
  };
  const token = "test-bot-token";
  const response = await request("/api/admin/services/7", {
    method: "DELETE",
    headers: { "X-Telegram-Init-Data": signedTelegramInitData(token, 123456) }
  }, { ...env(DB), TELEGRAM_BOT_TOKEN: token, ADMIN_TELEGRAM_USER_ID: "123456" });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Нельзя удалить услугу/i);
  assert.equal(calls.some(call => call.sql.startsWith("DELETE FROM services")), false);
});
