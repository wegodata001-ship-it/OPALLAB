import type { OrderStatus, ProductionPickCategory } from "@/lib/types";

export type ProductionPickStage = "DESIGN" | "PRINTING_3D" | "MILLING";

export type ProductionPickField = {
  kind: ProductionPickCategory;
  /** Button / dialog prompt shown on the workflow stage card. */
  prompt: string;
  /** Short label used when displaying the saved value. */
  shortLabel: string;
};

/** Which pick-lists each production stage exposes (order = display order). */
export const STAGE_PICK_FIELDS: Record<ProductionPickStage, ProductionPickField[]> = {
  DESIGN: [{ kind: "DESIGNER", prompt: "בחר שם מעצב", shortLabel: "מעצב" }],
  PRINTING_3D: [
    { kind: "PRINTER", prompt: "בחר מדפסת", shortLabel: "מדפסת" },
    { kind: "PRINT_MATERIAL", prompt: "בחר חומר ששימש בהדפסה", shortLabel: "חומר" },
  ],
  MILLING: [
    { kind: "MILLING_MATERIAL", prompt: "בחר חומר", shortLabel: "חומר" },
    { kind: "MILLING_MACHINE", prompt: "בחר מחרטה", shortLabel: "מחרטה" },
  ],
};

export const PRODUCTION_PICK_CATEGORIES: ProductionPickCategory[] = [
  "DESIGNER",
  "PRINTER",
  "PRINT_MATERIAL",
  "MILLING_MACHINE",
  "MILLING_MATERIAL",
];

export function isProductionPickStage(stage: OrderStatus | string): stage is ProductionPickStage {
  return stage === "DESIGN" || stage === "PRINTING_3D" || stage === "MILLING";
}

export function isProductionPickCategory(value: string): value is ProductionPickCategory {
  return (PRODUCTION_PICK_CATEGORIES as string[]).includes(value);
}

export function stageForPickCategory(kind: ProductionPickCategory): ProductionPickStage {
  for (const [stage, fields] of Object.entries(STAGE_PICK_FIELDS) as [ProductionPickStage, ProductionPickField[]][]) {
    if (fields.some((f) => f.kind === kind)) return stage;
  }
  throw new Error(`Unknown production pick category ${kind}`);
}

export const PRODUCTION_PICK_LABEL_MAX = 80;
