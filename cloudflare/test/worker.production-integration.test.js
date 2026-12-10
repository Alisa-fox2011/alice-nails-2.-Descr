import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";

function fakeDb() {
  const weekly = Array.from({ length: 7 }, (_, weekday) => ({
    weekday, is_working: weekday < 5 ? 1 : 0,
    start_time: weekday < 5 ? "10:00" : null,
    end_time: weekday < 5 ? "18:00" : null
  }));
  return {
    prepare(sql) {
      return {
        bind(...args) {
          this.args = args;
          return this;
        },
        async all() {
          if (sql.includes("FROM services WHERE is_active=1")) {
            return { results: [{ id: 1, name: "Маникюр", price_rub: 1200, duration_minutes: 90 }] };
          }
          if (sql.includes("FROM weekly_schedule")) return { results: weekly };
          if (sql.includes("FROM schedule_exceptions")) return { results: [] };
          if (sql.includes("FROM bookings")) return { results: [] };
          return { results: [] };
        }
      };
    }
  };
}
const env = () => ({ DB: fakeDb(), BOOKING_ENABLED: "false", ALLOWED_ORIGIN: "https://alisa-fox2011.github.io" });

test("health endpoint responds and applies the configured origin", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/health", {
    headers: { Origin: "https://alisa-fox2011.github.io" }
  }), env());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://alisa-fox2011.github.io");
  assert.deepEqual(await response.json(), { ok: true, service: "alice-nails-api" });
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

test("availability rejects malformed month and timezone values", async () => {
  const badMonth = await worker.fetch(new Request("https://api.example/api/availability?month=2026-13&tzOffset=-180"), env());
  const badZone = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=9999"), env());
  assert.equal(badMonth.status, 400);
  assert.equal(badZone.status, 400);
  const belowRange = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=-841"), env());
  const aboveRange = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=721"), env());
  const minValid = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=-840"), env());
  const maxValid = await worker.fetch(new Request("https://api.example/api/availability?month=2026-12&tzOffset=720"), env());
  assert.equal(belowRange.status, 400);
  assert.equal(aboveRange.status, 400);
  assert.equal(minValid.status, 200);
  assert.equal(maxValid.status, 200);
});

test("master overview is unavailable until Telegram credentials are configured", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/admin/overview"), env());
  assert.equal(response.status, 503);
});

test("booking endpoint remains closed even for a POST request", async () => {
  const response = await worker.fetch(new Request("https://api.example/api/bookings", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({})
  }), env());
  assert.equal(response.status, 423);
});
