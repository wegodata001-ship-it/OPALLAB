import type { OrderCatalogOption } from "@/lib/types";

/**
 * Display mode for production pick-list options, stored in `OrderCatalogOption.group`
 * (that column is only meaningful for SHADE groups otherwise).
 * - image + no flag → image and text
 * - image + IMAGE_ONLY → image only (label kept for history / accessibility)
 * - no image → text only
 */
export const CATALOG_IMAGE_ONLY = "IMAGE_ONLY";

export function isImageOnlyOption(option: Pick<OrderCatalogOption, "group" | "imagePath">): boolean {
  return Boolean(option.imagePath) && option.group === CATALOG_IMAGE_ONLY;
}
