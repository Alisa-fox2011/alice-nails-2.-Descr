import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("staging/current-ui-integration-preview.html", "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1])
  .filter((script) => script.trim());

assert.equal(scripts.length, 1, "expected exactly one application script");
assert.doesNotThrow(() => new vm.Script(scripts[0]), "application JavaScript must parse");

for (const id of ["clientPhone", "adminBookings", "adminClients", "allowedClientId"]) {
  assert.ok(html.includes('id="' + id + '"'), "missing UI element: " + id);
}

assert.ok(html.includes("alice-nails-api-staging.cmarikovaleksandr.workers.dev"), "staging API URL missing");
assert.ok(html.includes("bookingEnabled=false"), "booking must remain disabled by default");
assert.ok(html.includes("bookingEnabled=data.bookingEnabled===true"), "booking must follow the staging API feature flag");
assert.ok(html.includes("api('/api/bookings'"), "client booking form must submit through the staging API helper");
assert.ok(html.includes("result.booking?.id"), "client UI must verify the server-created booking ID");
assert.ok(html.includes("Это время уже прошло"), "past booking slots must be disabled");
assert.ok(html.includes("Это время уже занято"), "busy booking slots must be disabled");
assert.ok(!html.includes("alice-nails-api.cmarikovaleksandr.workers.dev"), "production API URL must not be present");
assert.ok(!html.includes('id="reset"'), "local-only reset must not be shown in connected admin UI");
assert.ok(html.includes("if(!tg?.initData)throw new Error('Откройте кабинет мастера из Telegram.')"), "master admin must require Telegram initData");
assert.ok(html.includes("remoteSnapshot=null;remoteReady=false;remoteAdmin=false"), "admin saving must fail closed if server state cannot be reloaded");
assert.ok(html.includes("незавершённые правки могли не сохраниться"), "partial admin saves must be clearly disclosed");
assert.ok(html.includes("Повторное сохранение отключено до успешной повторной загрузки"), "saving must remain blocked until remote state is verified");

assert.ok(html.includes("--bg:#f3f8f8"), "approved current color palette is missing");
assert.ok(html.includes("--rose:#078c91"), "approved turquoise accent is missing");

console.log("Current UI integration preview: syntax and safety checks passed");
