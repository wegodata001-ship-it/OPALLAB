import type { OrderStatus, ProductionPickCategory } from "@/lib/types";

export type ProductionPickStage = "DESIGN" | "PRINTING_3D" | "MILLING";

export type ProductionPickField = {
  kind: ProductionPickCategory;
  /** Button / dialog prompt shown on the workflow stage card. */
  prompt: string;
  /** Short label used when displaying the saved value. */
  shortLabel: string;
  /** Show the options as a large image gallery (name under each image); gallery options are added with an image. */
  gallery?: boolean;
  /** Label of the "+" menu item that adds a new option to this list. Lists with "+" have no free-text entry. */
  addLabel?: string;
};

/** Which pick-lists each production stage exposes (order = display order). */
export const STAGE_PICK_FIELDS: Record<ProductionPickStage, ProductionPickField[]> = {
  DESIGN: [{ kind: "DESIGNER", prompt: "בחר שם מעצב", shortLabel: "מעצב", addLabel: "הוסף מעצב" }],
  PRINTING_3D: [
    { kind: "PRINTER", prompt: "בחר מדפסת", shortLabel: "מדפסת", gallery: true, addLabel: "הוסף מדפסת" },
    { kind: "PRINT_MATERIAL", prompt: "בחר חומר הדפסה", shortLabel: "חומר", gallery: true, addLabel: "הוסף חומר הדפסה" },
  ],
  MILLING: [
    { kind: "MILLING_MACHINE", prompt: "בחר מחרטה", shortLabel: "מחרטה", gallery: true, addLabel: "הוסף מחרטה" },
    { kind: "MILLING_MATERIAL", prompt: "בחר חומר חריטה", shortLabel: "חומר", gallery: true, addLabel: "הוסף חומר חריטה" },
  ],
};

export function pickFieldFor(kind: ProductionPickCategory): ProductionPickField {
  return STAGE_PICK_FIELDS[stageForPickCategory(kind)].find((f) => f.kind === kind)!;
}

/** Gallery lists need an image for every new option; other lists (designers) are added by name only. */
export function pickCategoryRequiresImage(kind: ProductionPickCategory): boolean {
  return Boolean(pickFieldFor(kind).gallery);
}

/** Single button / dialog title per stage; all of the stage's picks are chosen in one dialog. */
export const STAGE_PICK_PROMPT: Record<ProductionPickStage, string> = {
  DESIGN: "בחר שם מעצב",
  PRINTING_3D: "בחר מדפסת וחומר",
  MILLING: "בחר מחרטה וחומר",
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
