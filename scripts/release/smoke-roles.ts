/**
 * POST-DEPLOY SMOKE TEST — read-only (GET requests + login/logout). Prints PASS/FAIL and counts only, never row data.
 *
 *   $env:OPAL_BASE_URL = "https://<production-domain>"
 *   # optional, per role to test (set in the shell only):
 *   $env:OPAL_TEST_ADMIN_USERNAME / $env:OPAL_TEST_ADMIN_PASSWORD
 *   ... SECRETARY, DESIGNER, PRINTER, MILLING, PACKAGING, DOCTOR, COURIER
 *   # optional, Data API lockdown check:
 *   $env:SUPABASE_URL / $env:SUPABASE_PUBLISHABLE_KEY
 *   npx tsx scripts/release/smoke-roles.ts
 */
const BASE = (process.env.OPAL_BASE_URL ?? "").replace(/\/$/, "");
const ROLES = ["ADMIN", "SECRETARY", "DESIGNER", "PRINTER", "MILLING", "PACKAGING", "DOCTOR", "COURIER"] as const;
type Role = (typeof ROLES)[number];
const PRODUCTION: Role[] = ["DESIGNER", "PRINTER", "MILLING", "PACKAGING"];

let failures = 0;
function check(ok: boolean, label: string) {
  if (!ok) failures++;
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${label}`);
}

async function get(path: string, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  let body: any = null;
  try {
    body = await res.json();
  } catch {}
  return { status: res.status, body: body?.data ?? body };
}

async function login(role: Role): Promise<string | null> {
  const username = process.env[`OPAL_TEST_${role}_USERNAME`];
  const password = process.env[`OPAL_TEST_${role}_PASSWORD`];
  if (!username || !password) return null;
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
    redirect: "manual",
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.startsWith("opal-lab-session="));
  check(res.status === 200 && !!cookie, `${role}: login`);
  return cookie ?? null;
}

async function anonymous() {
  console.log("\n# Anonymous");
  check((await get("/api/data")).status === 401, "GET /api/data → 401");
  check((await get("/api/orders/search?q=12")).status === 401, "GET /api/orders/search → 401");
  check((await get("/api/courier/shipments")).status === 401, "GET /api/courier/shipments → 401");
  check((await get("/api/couriers/logins")).status === 401, "GET /api/couriers/logins → 401");
  const me = await get("/api/auth/me");
  check(me.status === 200 && me.body?.user == null, "GET /api/auth/me → no user");
}

async function dataApi() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    console.log("\n# Data API: skipped (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY not set)");
    return;
  }
  console.log("\n# Data API with the public key (must be closed)");
  for (const table of ["Patient", "User", "Order", "Payment", "Shipment"]) {
    const res = await fetch(`${url}/rest/v1/${table}?select=id`, { method: "HEAD", headers: { apikey: key, Prefer: "count=exact" } });
    check(res.status !== 200 && res.status !== 206, `${table}: HTTP ${res.status}`);
  }
}

async function role(role: Role) {
  const cookie = await login(role);
  if (!cookie) {
    console.log(`\n# ${role}: skipped (no test credentials)`);
    return;
  }
  console.log(`\n# ${role}`);
  const me = await get("/api/auth/me", cookie);
  const user = me.body?.user;
  check(user && (user.role === role || user.roles?.includes(role)), `${role}: /api/auth/me returns the role`);
  check(!user?.password, `${role}: no password hash in /api/auth/me`);

  const data = await get("/api/data", cookie);
  const search = await get("/api/orders/search?q=12", cookie);
  const courier = await get("/api/courier/shipments", cookie);
  const logins = await get("/api/couriers/logins", cookie);
  const orders: any[] = data.body?.orders ?? [];

  if (role === "ADMIN") {
    check(data.status === 200 && orders.length > 0, `ADMIN: /api/data has orders (${orders.length})`);
    check(search.status === 200, "ADMIN: order search allowed");
    check(logins.status === 200, "ADMIN: courier logins management allowed");
  }
  if (role === "SECRETARY") {
    check(data.status === 200, "SECRETARY: /api/data 200");
    check(search.status === 200, "SECRETARY: order search allowed");
    check(courier.status === 403, "SECRETARY: courier area → 403");
  }
  if (PRODUCTION.includes(role)) {
    check(data.status === 200, `${role}: /api/data 200`);
    check(orders.every((o) => !o.patient?.idNumber), `${role}: no patient ID numbers in orders (${orders.length})`);
    const rows: any[] = Array.isArray(search.body) ? search.body : search.body?.results ?? [];
    check(search.status === 403 || rows.every((r) => !r.patientIdNumber), `${role}: search does not reveal ID numbers`);
    check(courier.status === 403, `${role}: courier area → 403`);
    check(logins.status === 403, `${role}: courier logins → 403`);
  }
  if (role === "DOCTOR") {
    const doctorIds = new Set(orders.map((o) => o.doctorId));
    check(data.status === 200 && doctorIds.size <= 1, `DOCTOR: only own orders (${orders.length} orders, ${doctorIds.size} doctor)`);
    check((data.body?.doctors ?? []).length <= 1, "DOCTOR: sees at most own doctor record");
    check((data.body?.couriers ?? []).length === 0, "DOCTOR: no couriers list");
    const payDoctors = new Set((data.body?.payments ?? []).map((p: any) => p.doctorId));
    check(payDoctors.size <= 1 && [...payDoctors].every((d) => doctorIds.size === 0 || doctorIds.has(d)), "DOCTOR: only own payments");
    check(courier.status === 403, "DOCTOR: courier area → 403");
    check(logins.status === 403, "DOCTOR: courier logins → 403");
  }
  if (role === "COURIER") {
    check(courier.status === 200 && Array.isArray(courier.body?.shipments), `COURIER: own shipments list (${courier.body?.shipments?.length ?? 0})`);
    check(orders.length === 0 && (data.body?.shipments ?? []).length === 0, "COURIER: /api/data has no orders/shipments");
    check(search.status === 403, "COURIER: order search → 403");
    check(logins.status === 403, "COURIER: courier logins → 403");
  }

  await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { cookie }, redirect: "manual" });
}

async function main() {
  if (!BASE) {
    console.error("OPAL_BASE_URL is required");
    process.exit(2);
  }
  console.log(`=== OPAL LAB smoke test → ${BASE} ===`);
  await anonymous();
  await dataApi();
  for (const r of ROLES) await role(r);
  console.log(`\n${failures ? `${failures} CHECK(S) FAILED` : "ALL CHECKS PASSED"}\n`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error("smoke test crashed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
