/**
 * ONE-TIME, OPERATOR-RUN `prisma migrate deploy` for the OPAL LAB upgrade release.
 * Not part of the Vercel build; run manually once, from the release commit, after a fresh backup.
 *
 * Usage (DIRECT_URL set in the current shell only — never in a file):
 *   npx tsx scripts/release/migrate-deploy-once.ts            # CHECK ONLY (default) — read-only, applies nothing
 *   npx tsx scripts/release/migrate-deploy-once.ts --execute  # checks, then `prisma migrate deploy`, then verify-upgrade
 *
 * Refuses to run unless:
 * - DIRECT_URL targets the opal-lab project on port 5432 (session/direct, not the 6543 transaction pooler).
 * - The installed prisma / @prisma/client match each other and package-lock.json.
 * - prisma/ has no uncommitted changes.
 * - _prisma_migrations has no failed rows, nothing applied that is missing locally,
 *   every applied checksum matches the local file (LF or CRLF; one known comment-only edit is accepted),
 *   and the pending migrations are exactly EXPECTED_PENDING.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";

const PROJECT_REF = "xhzqpikhazjspxcgiprw";
/** Applied in this order. The lockdown is idempotent, so it is still listed if it was hot-fixed out of band. */
const EXPECTED_PENDING = [
  "20261221090000_opal_upgrade_patient_courier_production",
  "20261221100000_lockdown_public_schema",
];
/** Rehearsal against a local restored copy only (e.g. PGlite socket). Never set for production. */
const LOCAL_REHEARSAL = process.env.OPAL_MIGRATE_LOCAL_REHEARSAL === "1";
const MIGRATIONS_DIR = join("prisma", "migrations");
const COUNTED_TABLES = ["Order", "Patient", "Doctor", "User", "Payment", "Shipment", "Courier", "OrderCatalogOption", "AuditLog"];
/** Applied migrations whose file was edited afterwards (comment only); schema verified identical by preflight. */
const KNOWN_EDITED_AFTER_APPLY = new Set(["20260711140000_attendance_selfie_method"]);

const EXECUTE = process.argv.includes("--execute");

function fail(message: string): never {
  console.error(`\n[STOP] ${message}\n`);
  process.exit(1);
}

function readVersion(pkg: string): string {
  return JSON.parse(readFileSync(join("node_modules", pkg, "package.json"), "utf8")).version;
}

function checkDirectUrl(raw: string | undefined): string {
  if (!raw) fail("DIRECT_URL is not set in this shell.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("DIRECT_URL is not a valid URL.");
  }
  if (LOCAL_REHEARSAL) {
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") fail("Local rehearsal only accepts localhost.");
    console.log(`  [WARN] LOCAL REHEARSAL → ${url.hostname}:${url.port}`);
    return raw;
  }
  const targetsProject = url.hostname === `db.${PROJECT_REF}.supabase.co` || decodeURIComponent(url.username).endsWith(`.${PROJECT_REF}`);
  if (!targetsProject) fail(`DIRECT_URL does not target project ${PROJECT_REF}.`);
  if ((url.port || "5432") !== "5432") fail("DIRECT_URL must use port 5432 (direct or session pooler), not the transaction pooler.");
  console.log(`  [OK]   DIRECT_URL → ${url.hostname}:5432 (project ${PROJECT_REF})`);
  return raw;
}

function checkPrismaVersions() {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  const locked = lock.packages?.["node_modules/prisma"]?.version;
  const cli = readVersion("prisma");
  const client = readVersion("@prisma/client");
  if (!locked || cli !== locked || client !== locked) {
    fail(`Prisma version mismatch: lockfile ${locked}, installed prisma ${cli}, @prisma/client ${client}. Run \`npm ci\` first.`);
  }
  console.log(`  [OK]   Prisma ${cli} (CLI = client = package-lock)`);
}

/** Line-ending-only differences are expected: --execute rewrites migration files to LF in place. */
function checkGit() {
  const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const dirty = [
    git(["diff", "--ignore-cr-at-eol", "--name-only", "HEAD", "--", "prisma"]),
    git(["ls-files", "--others", "--exclude-standard", "--", "prisma"]),
  ]
    .filter(Boolean)
    .join("\n");
  if (dirty) fail(`prisma/ has uncommitted changes:\n${dirty}`);
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
  console.log(`  [OK]   prisma/ clean at ${branch}@${head}`);
}

/** Prisma checksums are sha256 of the file bytes; past rows were written from both LF and CRLF checkouts. */
function localMigrations(normalize: boolean) {
  const result = new Map<string, { lf: string; crlf: string }>();
  const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
  for (const entry of readdirSync(MIGRATIONS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(MIGRATIONS_DIR, entry.name, "migration.sql");
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, "utf8");
    const lf = raw.replace(/\r\n/g, "\n");
    if (normalize && lf !== raw) writeFileSync(file, lf, "utf8");
    result.set(entry.name, { lf: sha(lf), crlf: sha(lf.replace(/\n/g, "\r\n")) });
  }
  return result;
}

async function countRows(pool: Pool) {
  const counts: Record<string, number> = {};
  for (const t of COUNTED_TABLES) {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM "${t}"`);
    counts[t] = rows[0].n;
  }
  return counts;
}

async function main() {
  console.log(`\n=== OPAL LAB migrate deploy (${EXECUTE ? "EXECUTE" : "CHECK ONLY"}) ===`);
  const directUrl = checkDirectUrl(process.env.DIRECT_URL);
  checkPrismaVersions();
  checkGit();

  const local = localMigrations(false);
  let pool = new Pool({ connectionString: directUrl, max: 1 });
  try {
    const { rows } = await pool.query<{
      migration_name: string;
      checksum: string;
      finished_at: Date | null;
      rolled_back_at: Date | null;
    }>(`SELECT migration_name, checksum, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at`);

    const failed = rows.filter((r) => !r.finished_at && !r.rolled_back_at);
    if (failed.length) fail(`Failed migration rows present: ${failed.map((r) => r.migration_name).join(", ")}. Resolve before deploying.`);

    const applied = rows.filter((r) => r.finished_at && !r.rolled_back_at);
    const appliedNames = new Set(applied.map((r) => r.migration_name));
    const missing = [...appliedNames].filter((n) => !local.has(n));
    if (missing.length) fail(`Applied in DB but missing locally: ${missing.join(", ")}`);

    const mismatched = applied
      .filter((r) => {
        const sums = local.get(r.migration_name)!;
        return r.checksum !== sums.lf && r.checksum !== sums.crlf;
      })
      .map((r) => r.migration_name);
    const unexpected = mismatched.filter((n) => !KNOWN_EDITED_AFTER_APPLY.has(n));
    if (unexpected.length) fail(`Checksum mismatch (local file vs DB): ${unexpected.join(", ")}`);
    for (const n of mismatched) console.log(`  [WARN] ${n}: known comment-only edit after apply (accepted)`);
    console.log(`  [OK]   ${applied.length} applied migrations, checksums match local content, no failed rows`);

    const pending = [...local.keys()].filter((n) => !appliedNames.has(n)).sort();
    if (pending.length === 0 && EXPECTED_PENDING.every((n) => appliedNames.has(n))) {
      console.log(`\nRelease migrations are already applied. Nothing to do.\n`);
      return;
    }
    if (pending.join(",") !== EXPECTED_PENDING.join(",")) {
      fail(`Expected pending migrations ${EXPECTED_PENDING.join(", ")}; found: ${pending.join(", ") || "none"}`);
    }
    console.log(`  [OK]   Pending, in order: ${EXPECTED_PENDING.join(", ")}`);

    const before = await countRows(pool);
    console.log(`  [INFO] Row counts before: ${JSON.stringify(before)}`);

    if (!EXECUTE) {
      console.log("\nCheck passed. Nothing was applied. Re-run with --execute during the approved release window.\n");
      return;
    }

    localMigrations(true);
    await pool.end();
    // The PGlite socket server serves one client at a time and frees the slot asynchronously.
    if (LOCAL_REHEARSAL) await new Promise((r) => setTimeout(r, 2000));
    console.log("\n--- prisma migrate deploy ---");
    const deploy = spawnSync(process.execPath, [join("node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], {
      stdio: "inherit",
      env: process.env,
    });
    if (deploy.status !== 0) {
      fail("prisma migrate deploy failed. Do NOT run reset. Run `npx prisma migrate status` and follow the recovery section of docs/release-runbook.md.");
    }

    pool = new Pool({ connectionString: directUrl, max: 1 });
    const after = await countRows(pool);
    const shrunk = COUNTED_TABLES.filter((t) => after[t] < before[t]);
    console.log(`  [INFO] Row counts after:  ${JSON.stringify(after)}`);
    if (shrunk.length) fail(`Row counts decreased for: ${shrunk.join(", ")}`);
    console.log("  [OK]   No row count decreased");

    const { rows: lock } = await pool.query<{ tables: number; rls: number; anon: number }>(`
      SELECT count(*)::int AS tables,
             count(*) FILTER (WHERE c.relrowsecurity)::int AS rls,
             CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
                  THEN count(*) FILTER (WHERE has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))::int
                  ELSE 0 END AS anon
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);
    if (lock[0].rls !== lock[0].tables || lock[0].anon !== 0) {
      fail(`Lockdown incomplete: RLS on ${lock[0].rls}/${lock[0].tables} tables, anon privileges on ${lock[0].anon}`);
    }
    console.log(`  [OK]   Lockdown: RLS on ${lock[0].tables}/${lock[0].tables} tables, anon has no table privileges`);
  } finally {
    await pool.end().catch(() => {});
  }
  if (LOCAL_REHEARSAL) await new Promise((r) => setTimeout(r, 2000));

  console.log("\n--- verify-upgrade (read-only) ---");
  const verify = spawnSync(process.execPath, [join("node_modules", "tsx", "dist", "cli.mjs"), join("scripts", "verify-upgrade.ts")], {
    stdio: "inherit",
    env: process.env,
  });
  if (verify.status !== 0) fail("verify-upgrade reported failures.");
  console.log("\nMigration applied and verified. Proceed to the single Merge/Deploy step only after approval.\n");
}

main().catch((e) => {
  console.error("migrate-deploy-once failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
