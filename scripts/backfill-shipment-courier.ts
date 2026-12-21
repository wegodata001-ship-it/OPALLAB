/**
 * ONE-TIME DATA UPGRADE — link legacy shipments (free-text courierName/courierPhone) to Courier.id.
 *
 * Usage:
 *   npx tsx scripts/backfill-shipment-courier.ts            # DRY RUN (default) — prints the plan, writes nothing
 *   npx tsx scripts/backfill-shipment-courier.ts --execute  # writes courierId only where it is NULL
 *
 * Safety:
 * - Only sets Shipment.courierId where it is currently NULL. Never clears or overwrites.
 * - courierName / courierPhone are never modified.
 * - Links only on a unique exact (normalized) name match, plus phone when the shipment has one.
 * - Requires the 20261221090000_opal_upgrade_patient_courier_production migration to be applied.
 */
import { config } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { matchCourierId } from "../src/lib/shipping/courier-match";

config({ path: ".env.local" });
config();

const EXECUTE = process.argv.includes("--execute");

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is missing");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const couriers = await prisma.courier.findMany({ select: { id: true, name: true, phone: true } });
    const shipments = await prisma.shipment.findMany({
      where: { courierId: null },
      select: { id: true, deliveryNote: true, courierName: true, courierPhone: true },
    });

    const plan: { id: string; deliveryNote: string; courierId: string }[] = [];
    const unmatched: { deliveryNote: string; courierName: string | null; courierPhone: string | null }[] = [];
    for (const s of shipments) {
      const courierId = matchCourierId(couriers, s.courierName, s.courierPhone);
      if (courierId) plan.push({ id: s.id, deliveryNote: s.deliveryNote, courierId });
      else unmatched.push({ deliveryNote: s.deliveryNote, courierName: s.courierName, courierPhone: s.courierPhone });
    }

    const byCourier = new Map<string, number>();
    for (const p of plan) byCourier.set(p.courierId, (byCourier.get(p.courierId) ?? 0) + 1);

    console.log(`\n=== Shipment → Courier backfill (${EXECUTE ? "EXECUTE" : "DRY RUN"}) ===`);
    console.log(`Couriers: ${couriers.length}`);
    console.log(`Shipments without courierId: ${shipments.length}`);
    console.log(`Will link: ${plan.length}`);
    for (const [courierId, count] of byCourier) {
      const c = couriers.find((x) => x.id === courierId);
      console.log(`  - ${c?.name ?? courierId}: ${count}`);
    }
    console.log(`Left unlinked (no unique match): ${unmatched.length}`);
    for (const u of unmatched.slice(0, 50)) {
      console.log(`  - ${u.deliveryNote}: "${u.courierName ?? ""}" ${u.courierPhone ?? ""}`);
    }
    if (unmatched.length > 50) console.log(`  ... ${unmatched.length - 50} more`);

    if (!EXECUTE) {
      console.log("\nDry run only. Re-run with --execute to write.\n");
      return;
    }

    let updated = 0;
    for (const p of plan) {
      const res = await prisma.shipment.updateMany({
        where: { id: p.id, courierId: null },
        data: { courierId: p.courierId },
      });
      updated += res.count;
    }
    console.log(`\nUpdated ${updated} shipment(s).\n`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((e) => {
  console.error("Backfill failed:", e);
  process.exit(1);
});
