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


const deployWorkflow = readFileSync(".github/workflows/deploy-alice-staging-integration.yml", "utf8");
assert.ok(deployWorkflow.includes("workflow_dispatch:"), "staging deploy must require manual dispatch");
assert.ok(deployWorkflow.includes("github.ref == 'refs/heads/work/integrate-current-ui-staging-api'"), "staging deploy must be branch-restricted");
assert.ok(deployWorkflow.includes('database_id = "1bbf3db9-1b3e-4df1-a5c9-7f0fa5308fe5"'), "staging D1 ID must be pinned in the staging config");
assert.ok(deployWorkflow.includes('BOOKING_ENABLED = "false"'), "staging deployment must keep booking disabled");
assert.ok(deployWorkflow.includes("alice-nails-staging-db"), "staging deployment must target the staging database name");
assert.ok(deployWorkflow.includes("if grep -q 'adce0514-b438-4393-9bdf-87aa26d20f1b' wrangler.staging.toml; then"), "deploy workflow must explicitly reject the production D1 ID");
assert.ok(!deployWorkflow.includes('database_id = "adce0514-b438-4393-9bdf-87aa26d20f1b"'), "production D1 ID must never be configured as the deployment target");
assert.ok(!deployWorkflow.includes("alice-nails-api.cmarikovaleksandr.workers.dev"), "production Worker URL must not appear in the deploy workflow");

console.log("Current UI integration preview: syntax and safety checks passed");
