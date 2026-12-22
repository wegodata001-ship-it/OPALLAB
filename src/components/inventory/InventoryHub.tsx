"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Bone, Boxes, ChevronLeft, Drill, FileText, FlaskConical, Gem, Hexagon, Palette, Puzzle } from "lucide-react";
import { TITANIUM_HUB_LAST_INDEX } from "@/lib/inventory/titanium-constants";
import type { InventoryModuleType } from "@/components/inventory/InventoryStockTools";

export type InventoryHubCategory = { slug: string; module: InventoryModuleType; title: string; icon: LucideIcon };

/** Fixed hub order; titanium is spliced in at its configured index and BMMA goes last. */
const STATIC_CATEGORIES: InventoryHubCategory[] = [
  { slug: "zirconia", module: "ZIRCONIA", title: "מלאי זירקונים", icon: Gem },
  { slug: "drills", module: "DRILLS", title: "מלאי מקדחים", icon: Drill },
  { slug: "clinic-materials", module: "CLINIC_MATERIALS", title: "מלאי חומרים למרפאה", icon: FlaskConical },
  { slug: "implants", module: "IMPLANTS", title: "מלאי שתלים", icon: Bone },
  { slug: "doctor-parts", module: "DOCTOR_PARTS", title: "חלקים רופאים", icon: Puzzle },
  { slug: "misc-materials", module: "OTHER_MATERIALS", title: "מלאי חומרים שונים", icon: Boxes },
];

export type InventoryHubNames = {
  titaniumName: string;
  titaniumHubSortOrder: number | null;
  titaniumArchived: boolean;
  bmmaName: string;
};

export const DEFAULT_HUB_NAMES: InventoryHubNames = {
  titaniumName: "מלאי טיטניום",
  titaniumHubSortOrder: null,
  titaniumArchived: false,
  bmmaName: "BMMA",
};

export function inventoryHubCategories(names: InventoryHubNames): InventoryHubCategory[] {
  const titanium: InventoryHubCategory = {
    slug: "titanium",
    module: "TITANIUM",
    title: names.titaniumArchived ? `${names.titaniumName} (בארכיון)` : names.titaniumName,
    icon: Hexagon,
  };
  const index = Math.min(Math.max(names.titaniumHubSortOrder ?? TITANIUM_HUB_LAST_INDEX, 0), TITANIUM_HUB_LAST_INDEX);
  const list = [...STATIC_CATEGORIES];
  list.splice(index, 0, titanium);
  list.push({ slug: "bmma", module: "BMMA", title: names.bmmaName, icon: Palette });
  return list;
}

export function inventoryCategoryBySlug(slug: string, names: InventoryHubNames = DEFAULT_HUB_NAMES) {
  return inventoryHubCategories(names).find((category) => category.slug === slug) ?? null;
}

export type InventoryHubCard = { key: string; href: string; title: string; icon: LucideIcon; meta?: string; tone?: "warn" };

export function inventoryHubCards(basePath: string, names: InventoryHubNames, withReports: boolean): InventoryHubCard[] {
  const cards: InventoryHubCard[] = inventoryHubCategories(names).map((category) => ({
    key: category.slug,
    href: `${basePath}/${category.slug}`,
    title: category.title,
    icon: category.icon,
  }));
  if (withReports) cards.push({ key: "reports", href: `${basePath}/reports`, title: "דוחות מלאי", icon: FileText });
  return cards;
}

export function InventoryHubGrid({ cards }: { cards: InventoryHubCard[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Link
            key={card.key}
            href={card.href}
            className="group flex min-h-[9.5rem] items-center gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-opal-gold hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-opal-gold"
          >
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-opal-gold shadow-sm transition group-hover:bg-slate-800">
              <Icon className="h-7 w-7" strokeWidth={1.75} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold text-slate-900">{card.title}</span>
              {card.meta ? <span className={`mt-1 block text-sm ${card.tone === "warn" ? "text-red-600" : "text-slate-500"}`}>{card.meta}</span> : null}
            </span>
            <ChevronLeft className="h-5 w-5 shrink-0 text-opal-gold transition duration-200 group-hover:-translate-x-1" />
          </Link>
        );
      })}
    </div>
  );
}
