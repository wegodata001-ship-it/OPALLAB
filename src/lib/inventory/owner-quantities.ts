export type OwnerQuantity = { quantity: number; minQuantity: number | null; updatedAt: string };

/** A doctor's balances keyed by catalog leaf id. Leaves the doctor never held are absent. */
export type OwnerQuantities = Map<string, OwnerQuantity>;

/**
 * Swaps a catalog leaf's lab balance for the doctor's. Lab quantities never leak into a doctor view:
 * a leaf without a doctor row shows `empty` (0, or null where the screen supports "no balance").
 */
export function ownerQuantity<E extends number | null>(stock: OwnerQuantities | undefined, id: string, labQuantity: number | E, empty: E): number | E {
  if (!stock) return labQuantity;
  return stock.get(id)?.quantity ?? empty;
}

export function ownerMinimum<E extends number | null>(stock: OwnerQuantities | undefined, id: string, labMinimum: number | E, empty: E): number | E {
  if (!stock) return labMinimum;
  return stock.get(id)?.minQuantity ?? empty;
}
