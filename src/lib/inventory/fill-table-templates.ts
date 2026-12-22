import type { InventoryModuleType } from "@prisma/client";

/**
 * Table shapes copied from the lab's Word inventory sheets. Structure only: names, codes, sizes,
 * heights and colors. Quantities that appeared in the SURCAM sample are intentionally absent.
 */
export type FillTableKind = "grid" | "list";

export type FillTableTemplate = {
  id: string;
  module: InventoryModuleType;
  title: string;
  kind: FillTableKind;
  corner: string;
  columns: string[];
  rows: string[];
  /** When set, the grid is filled against one catalog parent the user picks (zirconia model). */
  pick?: "zirconia-model";
};

const SHADE_COLORS = ["A1", "A2", "A3", "A3.5", "A4", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4", "D2", "D3", "D4", "BL1", "BL2", "BL3", "BL4"];
const DISC_HEIGHTS = ["12", "14", "16", "18", "20", "22", "25"];

export const FILL_TABLES: FillTableTemplate[] = [
  {
    id: "SURCAM",
    module: "IMPLANTS",
    title: "SURCAM",
    kind: "grid",
    corner: "SURCAM",
    columns: ["8", "10", "11.5", "13", "16", "18"],
    rows: ["3.75", "8.0", "4.2 S-TYPE", "4.2 U-TYPE"],
  },
  {
    id: "MIS",
    module: "IMPLANTS",
    title: "MIS",
    kind: "grid",
    corner: "MIS",
    columns: ["6", "8", "10", "11.5", "13"],
    rows: ["3.3", "3.75", "4.2", "5"],
  },
  {
    id: "EMAX",
    module: "BMMA",
    title: "EMAX",
    kind: "grid",
    corner: "צבע / גובהה",
    columns: ["L12", "C14", "C16", "B32", "B40"],
    rows: SHADE_COLORS,
  },
  {
    id: "ZIR",
    module: "ZIRCONIA",
    title: "ZIR",
    kind: "grid",
    corner: "צבע / גובהה",
    columns: DISC_HEIGHTS,
    rows: SHADE_COLORS,
    pick: "zirconia-model",
  },
  {
    id: "PARTS",
    module: "DOCTOR_PARTS",
    title: "חלקים",
    kind: "list",
    corner: "קוד",
    columns: ["כמות"],
    rows: [
      "MN-TB001", "MN-TB002", "MN-TBC15", "MN-FTB15", "MN-TBC30", "MN-FTB30", "MN-MAC10", "MN-MAN10", "MN-MAN20", "MN-AT101",
      "MD-TB001", "MD-TB002", "MD-TBC15", "MD-FTB15", "MD-TBC30", "MD-FTB30", "MD-MAC10", "MD-AN150", "MD-AN251",
      "MW-TB001", "MW-TB002",
      "SMS-6030", "SMS-6031", "SMS-6032", "SMS-6033", "SMS-0040", "SMS-100031R", "SMS-100033R", "SMS-100034R", "SMS-0030",
      "CMU-10006", "NSU-3821 PROSEAL", "CMU-300134",
      "ANALOG SURCAM DIRECT", "ANALOG PROSEAL", "DASM-100040", "ANALOG NARROW", "ANALOG STANDARD", "ANALOG WIDE",
    ],
  },
  {
    id: "TI-BLANK",
    module: "TITANIUM",
    title: "TI BLANK",
    kind: "list",
    corner: "TI BLNAK",
    columns: ["כמות"],
    rows: ["4988", "4989"],
  },
  {
    id: "TIT",
    module: "TITANIUM",
    title: "TIT",
    kind: "grid",
    corner: "GRADE",
    columns: ["10", "12", "14", "16", "18", "20"],
    rows: ["4", "5"],
  },
  {
    id: "PMMA",
    module: "BMMA",
    title: "PMMA",
    kind: "grid",
    corner: "צבע / גובהה",
    columns: DISC_HEIGHTS,
    rows: ["B1", "A1", "A2", "BL1", "BL2", "CLEAR"],
  },
];

export const GENERIC_TABLE_ID = "GENERIC";

export function tablesForModule(module: InventoryModuleType): FillTableTemplate[] {
  return FILL_TABLES.filter((table) => table.module === module);
}

export function findFillTable(module: InventoryModuleType, tableId: string): FillTableTemplate | null {
  return FILL_TABLES.find((table) => table.module === module && table.id === tableId) ?? null;
}

export function cellKey(row: string, column: string) {
  return `${row}\u0000${column}`;
}

/** Empty means "leave the current balance". A typed 0 is a real balance. Anything else must be a whole number ≥ 0. */
export function parseFillQuantity(raw: string): { ok: true; quantity: number | null } | { ok: false; message: string } {
  const text = raw.trim();
  if (!text) return { ok: true, quantity: null };
  if (!/^\d+$/.test(text)) return { ok: false, message: "יש להזין מספר שלם שאינו שלילי" };
  const quantity = Number(text);
  if (!Number.isSafeInteger(quantity)) return { ok: false, message: "הכמות גדולה מדי" };
  return { ok: true, quantity };
}
