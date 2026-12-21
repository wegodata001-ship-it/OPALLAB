/**
 * READ-ONLY post-migration verification for the OPAL LAB upgrade.
 *   npx tsx scripts/verify-upgrade.ts
 * Checks that the additive migration landed (columns, enum values, table) and prints row counts.
 * Performs no writes.
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: ".env.local" });
config();

const EXPECTED_COLUMNS: [table: string, column: string][] = [
  ["Patient", "idNumber"],
  ["Courier", "userId"],
  ["OrderCatalogOption", "imagePath"],
  ["OrderCatalogOption", "description"],
  ["Shipment", "courierId"],
  ["Shipment", "arrivedAt"],
  ["Shipment", "arrivedByUserId"],
  ["Shipment", "arrivalPhotoPath"],
  ["Shipment", "arrivalLatitude"],
  ["Shipment", "arrivalLongitude"],
  ["Shipment", "arrivalNotes"],
];

const EXPECTED_ENUM_VALUES: [enumName: string, value: string][] = [
  ["UserRole", "COURIER"],
  ["OrderCatalogCategory", "DESIGNER"],
  ["OrderCatalogCategory", "PRINTER"],
  ["OrderCatalogCategory", "PRINT_MATERIAL"],
  ["OrderCatalogCategory", "MILLING_MACHINE"],
  ["OrderCatalogCategory", "MILLING_MATERIAL"],
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DIRECT_URL || process.env.DATABASE_URL });
  let failures = 0;
  const ok = (m: string) => console.log(`  [OK]   ${m}`);
  const bad = (m: string) => {
    console.log(`  [FAIL] ${m}`);
    failures++;
  };
  try {
    const client = await pool.connect();
    await client.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const db = { query: (sql: string, params?: unknown[]) => client.query(sql, params) };
    console.log("\n=== OPAL LAB upgrade verification (read-only) ===\n");

    const mig = await db.query(
      `SELECT migration_name, finished_at FROM "_prisma_migrations" WHERE migration_name = $1`,
      ["20261221090000_opal_upgrade_patient_courier_production"],
    );
    if (mig.rows[0]?.finished_at) ok("migration 20261221090000_opal_upgrade_patient_courier_production applied");
    else bad("migration 20261221090000_opal_upgrade_patient_courier_production NOT applied");

    for (const [table, column] of EXPECTED_COLUMNS) {
      const r = await db.query(
        `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
        [table, column],
      );
      if (r.rowCount) ok(`${table}.${column}`);
      else bad(`${table}.${column} missing`);
    }

    for (const [enumName, value] of EXPECTED_ENUM_VALUES) {
      const r = await db.query(
        `SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 AND e.enumlabel = $2`,
        [enumName, value],
      );
      if (r.rowCount) ok(`${enumName}.${value}`);
      else bad(`${enumName}.${value} missing`);
    }

    const t = await db.query(`SELECT to_regclass('"OrderProductionSelection"') AS t`);
    if (t.rows[0]?.t) ok("table OrderProductionSelection");
    else bad("table OrderProductionSelection missing");

    const counts = await db.query(`
      SELECT
        (SELECT count(*) FROM "Order")    AS orders,
        (SELECT count(*) FROM "Patient")  AS patients,
        (SELECT count(*) FROM "Patient" WHERE "idNumber" IS NOT NULL) AS patients_with_id,
        (SELECT count(*) FROM "Shipment") AS shipments,
        (SELECT count(*) FROM "Shipment" WHERE "courierId" IS NOT NULL) AS shipments_linked,
        (SELECT count(*) FROM "Courier")  AS couriers,
        (SELECT count(*) FROM "Payment")  AS payments,
        (SELECT count(*) FROM "User")     AS users
    `);
    console.log("\nRow counts:", counts.rows[0]);
    client.release();
  } catch (e) {
    bad(`verification crashed: ${(e as Error).message}`);
  } finally {
    await pool.end();
  }
  console.log(failures === 0 ? "\nALL CHECKS PASSED\n" : `\n${failures} CHECK(S) FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
