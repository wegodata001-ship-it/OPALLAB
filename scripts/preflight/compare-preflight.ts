/**
 * Offline analysis of preflight-readonly.sql output — no DB connection.
 *   npx tsx scripts/preflight/compare-preflight.ts <preflight-output.json>
 * Compares the live DB (as reported by the read-only query) against:
 *   - prisma/migrations (applied / missing / unknown / failed)
 *   - the pre-upgrade schema on `main` (schema drift: tables, columns, nullability, types, enums)
 *   - upgrade compatibility (new objects absent, storage buckets, data conflicts)
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UPGRADE_MIGRATION = "20261221090000_opal_upgrade_patient_courier_production";
const BASE_REF = process.env.PREFLIGHT_BASE_REF ?? "main";

type Col = { t: string; c: string; type: string; nullable: boolean };
type Preflight = {
  database: string;
  server_version: string;
  migrations: { name: string; finished: boolean; rolled_back: boolean; applied_steps: number }[];
  public_columns: Col[];
  enums: Record<string, string[]>;
  upgrade_objects_already_present: Record<string, boolean>;
  counts: Record<string, unknown>;
  compat: Record<string, unknown>;
  storage_buckets: { id: string; public: boolean; file_size_limit: number | null; allowed_mime_types: string[] | null }[];
  storage_object_counts: Record<string, number>;
};

const problems: string[] = [];
const warnings: string[] = [];
const ok = (m: string) => console.log(`  [OK]   ${m}`);
const fail = (m: string) => {
  problems.push(m);
  console.log(`  [FAIL] ${m}`);
};
const warn = (m: string) => {
  warnings.push(m);
  console.log(`  [WARN] ${m}`);
};

function findPreflight(node: unknown): Preflight | null {
  if (!node) return null;
  if (typeof node === "string") {
    try {
      return findPreflight(JSON.parse(node));
    } catch {
      return null;
    }
  }
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findPreflight(n);
      if (r) return r;
    }
    return null;
  }
  if (typeof node === "object") {
    const o = node as Record<string, unknown>;
    if ("migrations" in o && "public_columns" in o) return o as unknown as Preflight;
    for (const v of Object.values(o)) {
      const r = findPreflight(v);
      if (r) return r;
    }
  }
  return null;
}

function loadPreflight(file: string): Preflight {
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const start = raw.search(/[[{]/);
  const parsed = findPreflight(JSON.parse(raw.slice(start)));
  if (!parsed) throw new Error("preflight JSON not found in output file");
  return parsed;
}

const SQL_TO_UDT: Record<string, string> = {
  TEXT: "text",
  INTEGER: "int4",
  BIGINT: "int8",
  SMALLINT: "int2",
  BOOLEAN: "bool",
  "DOUBLE PRECISION": "float8",
  REAL: "float4",
  JSONB: "jsonb",
  JSON: "json",
  DATE: "date",
  UUID: "uuid",
  BYTEA: "bytea",
};

function sqlTypeToUdt(sqlType: string): string {
  let t = sqlType.trim();
  const isArray = t.endsWith("[]");
  if (isArray) t = t.slice(0, -2);
  let udt: string;
  if (/^TIMESTAMP\(\d+\)$/.test(t) || t === "TIMESTAMP") udt = "timestamp";
  else if (/^TIMESTAMPTZ/.test(t)) udt = "timestamptz";
  else if (/^DECIMAL|^NUMERIC/.test(t)) udt = "numeric";
  else if (/^VARCHAR/.test(t)) udt = "varchar";
  else if (/^"(.+)"$/.test(t)) udt = t.slice(1, -1);
  else udt = SQL_TO_UDT[t] ?? t.toLowerCase();
  return isArray ? `_${udt}` : udt;
}

function expectedFromBaseSchema() {
  const schemaFile = join(tmpdir(), `preflight-base-schema-${Date.now()}.prisma`);
  writeFileSync(schemaFile, execFileSync("git", ["show", `${BASE_REF}:prisma/schema.prisma`], { encoding: "utf8" }));
  const sql = execFileSync(
    process.execPath,
    ["node_modules/prisma/build/index.js", "migrate", "diff", "--from-empty", "--to-schema", schemaFile, "--script"],
    { encoding: "utf8", env: { ...process.env, DIRECT_URL: "postgresql://offline:offline@127.0.0.1:1/offline" }, stdio: ["ignore", "pipe", "ignore"] },
  );
  const columns = new Map<string, { type: string; nullable: boolean }>();
  const tables = new Set<string>();
  for (const m of sql.matchAll(/CREATE TABLE "([^"]+)" \(([\s\S]*?)\n\);/g)) {
    const table = m[1]!;
    tables.add(table);
    for (const line of m[2]!.split("\n")) {
      const cm = line.trim().match(/^"([^"]+)"\s+(.+?)(,)?$/);
      if (!cm) continue;
      const rest = cm[2]!;
      const typeMatch = rest.match(
        /^("[^"]+"(?:\[\])?|DOUBLE PRECISION(?:\[\])?|[A-Z]+(?:\(\d+(?:,\d+)?\))?(?:\[\])?)(?=\s|,|$)/,
      );
      const sqlType = typeMatch ? typeMatch[1]! : rest.split(" ")[0]!;
      columns.set(`${table}.${cm[1]}`, { type: sqlTypeToUdt(sqlType), nullable: !/NOT NULL/.test(rest) });
    }
  }
  const enums = new Map<string, string[]>();
  for (const m of sql.matchAll(/CREATE TYPE "([^"]+)" AS ENUM \(([^)]*)\);/g)) {
    enums.set(m[1]!, [...m[2]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!));
  }
  return { tables, columns, enums };
}

function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: compare-preflight.ts <preflight-output.json>");
  const pf = loadPreflight(file);

  console.log(`\nDatabase: ${pf.database} · PostgreSQL ${pf.server_version}`);

  console.log("\n1) Migrations");
  const local = readdirSync("prisma/migrations", { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const applied = new Map(pf.migrations.map((m) => [m.name, m]));
  const failed = pf.migrations.filter((m) => !m.finished && !m.rolled_back);
  if (failed.length) fail(`failed / unfinished migrations in DB: ${failed.map((m) => m.name).join(", ")}`);
  else ok("no failed or unfinished migrations");
  const missing = local.filter((n) => n !== UPGRADE_MIGRATION && !applied.get(n)?.finished);
  if (missing.length) fail(`local migrations not applied in DB (would also run on deploy): ${missing.join(", ")}`);
  else ok(`all ${local.length - 1} pre-upgrade migrations are applied`);
  const unknown = pf.migrations.filter((m) => m.finished && !local.includes(m.name)).map((m) => m.name);
  if (unknown.length) fail(`DB has migrations not in the repo: ${unknown.join(", ")}`);
  else ok("no unknown migrations in DB");
  if (applied.get(UPGRADE_MIGRATION)) fail("upgrade migration is already recorded in DB");
  else ok("upgrade migration not yet applied (expected)");

  console.log(`\n2) Schema drift vs ${BASE_REF}:prisma/schema.prisma`);
  const expected = expectedFromBaseSchema();
  const live = new Map(pf.public_columns.map((c) => [`${c.t}.${c.c}`, c]));
  const liveTables = new Set(pf.public_columns.map((c) => c.t));
  const missingTables = [...expected.tables].filter((t) => !liveTables.has(t));
  const extraTables = [...liveTables].filter((t) => !expected.tables.has(t));
  const missingCols: string[] = [];
  const typeDiffs: string[] = [];
  const nullDiffs: string[] = [];
  const listNotNull: string[] = [];
  for (const [key, exp] of expected.columns) {
    const l = live.get(key);
    if (!l) {
      if (!missingTables.includes(key.split(".")[0]!)) missingCols.push(key);
      continue;
    }
    if (l.type !== exp.type) typeDiffs.push(`${key} (db ${l.type}, schema ${exp.type})`);
    if (l.nullable !== exp.nullable) {
      // Prisma emits scalar lists as nullable; a NOT NULL list column is stricter and never written as NULL.
      if (exp.type.startsWith("_") && !l.nullable) listNotNull.push(key);
      else nullDiffs.push(`${key} (db ${l.nullable ? "NULL" : "NOT NULL"})`);
    }
  }
  const extraCols = [...live.keys()].filter((k) => !expected.columns.has(k) && expected.tables.has(k.split(".")[0]!));
  missingTables.length ? fail(`tables missing in DB: ${missingTables.join(", ")}`) : ok(`all ${expected.tables.size} tables present`);
  missingCols.length ? fail(`columns missing in DB: ${missingCols.join(", ")}`) : ok("no missing columns");
  typeDiffs.length ? fail(`column type differences: ${typeDiffs.join("; ")}`) : ok("column types match");
  nullDiffs.length ? fail(`nullability differences: ${nullDiffs.join("; ")}`) : ok("nullability matches");
  if (listNotNull.length) warn(`list columns NOT NULL in DB (hand-written migration, compatible): ${listNotNull.join(", ")}`);
  if (extraTables.length) warn(`extra tables in DB (not managed by Prisma, untouched): ${extraTables.join(", ")}`);
  if (extraCols.length) warn(`extra columns in DB (untouched by migration): ${extraCols.join(", ")}`);
  const enumDiffs: string[] = [];
  for (const [name, vals] of expected.enums) {
    const lv = pf.enums[name];
    if (!lv) enumDiffs.push(`${name} missing`);
    else {
      const miss = vals.filter((v) => !lv.includes(v));
      const extra = lv.filter((v) => !vals.includes(v));
      if (miss.length) enumDiffs.push(`${name} missing ${miss.join("/")}`);
      if (extra.length) enumDiffs.push(`${name} has extra ${extra.join("/")}`);
    }
  }
  enumDiffs.length ? fail(`enum differences: ${enumDiffs.join("; ")}`) : ok(`all ${expected.enums.size} enums match`);

  console.log("\n3) Upgrade migration fit");
  const present = Object.entries(pf.upgrade_objects_already_present).filter(([, v]) => v);
  present.length ? fail(`objects from the upgrade already exist: ${present.map(([k]) => k).join(", ")}`) : ok("none of the new objects exist yet");
  const newEnumVals: [string, string][] = [
    ["UserRole", "COURIER"],
    ...["DESIGNER", "PRINTER", "PRINT_MATERIAL", "MILLING_MACHINE", "MILLING_MATERIAL"].map((v) => ["OrderCatalogCategory", v] as [string, string]),
  ];
  const clash = newEnumVals.filter(([e, v]) => pf.enums[e]?.includes(v));
  clash.length ? fail(`enum values already exist: ${clash.map(([e, v]) => `${e}.${v}`).join(", ")}`) : ok("new enum values do not exist yet");
  const major = Number(String(pf.server_version).split(".")[0]);
  major >= 12 ? ok(`PostgreSQL ${major} supports ALTER TYPE ADD VALUE inside a transaction`) : fail(`PostgreSQL ${major} < 12`);

  console.log("\n4) Data compatibility");
  const c = pf.compat;
  Number(c.catalog_group_IMAGE_ONLY_in_use) > 0
    ? fail(`${c.catalog_group_IMAGE_ONLY_in_use} catalog options already use group "IMAGE_ONLY"`)
    : ok('catalog group value "IMAGE_ONLY" is unused');
  Number(c.usernames_like_courier_placeholder) > 0
    ? fail("users with @couriers.opal.local email already exist")
    : ok("courier placeholder email domain is unused");
  Number(c.courier_duplicate_name_phone) > 0
    ? warn(`${c.courier_duplicate_name_phone} duplicate courier name+phone groups — backfill leaves those shipments unassigned`)
    : ok("no duplicate couriers (name+phone)");

  console.log("\n5) Storage");
  for (const id of ["order-files", "inventory-images"]) {
    const b = pf.storage_buckets.find((x) => x.id === id);
    if (!b) {
      fail(`bucket ${id} not found`);
      continue;
    }
    const mimes = b.allowed_mime_types;
    const imagesAllowed = !mimes || mimes.length === 0 || mimes.some((m) => m === "image/*" || m.startsWith("image/"));
    const limitMb = b.file_size_limit ? b.file_size_limit / 1024 / 1024 : null;
    const needMb = id === "order-files" ? 10 : 5;
    imagesAllowed ? ok(`${id}: images allowed (${mimes?.length ? mimes.join(",") : "any type"})`) : fail(`${id}: image MIME types not allowed`);
    limitMb === null || limitMb >= needMb ? ok(`${id}: size limit ${limitMb ? `${limitMb}MB` : "none"} ≥ ${needMb}MB`) : fail(`${id}: size limit ${limitMb}MB < ${needMb}MB`);
    b.public ? warn(`${id} is PUBLIC — new images are served by signed URL but would also be publicly reachable`) : ok(`${id}: private (signed URLs)`);
  }

  console.log("\n6) Counts (for post-deploy comparison)");
  console.log(JSON.stringify(pf.counts, null, 2));
  console.log("storage objects:", JSON.stringify(pf.storage_object_counts));

  console.log(`\nRESULT: ${problems.length} blocking, ${warnings.length} warnings`);
  process.exit(problems.length ? 1 : 0);
}

main();
