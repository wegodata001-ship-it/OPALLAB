export function normalizeCourierName(name: string | null | undefined): string {
  return (name ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase("he");
}

/** Digits only, Israeli +972 prefix folded to a leading 0. */
export function normalizeCourierPhone(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D+/g, "");
  if (digits.startsWith("972")) return `0${digits.slice(3)}`;
  return digits;
}

/**
 * Find the courier a legacy free-text shipment belongs to.
 * Requires an exact (normalized) name match; when the shipment has a phone it must match too.
 * Returns null when there is no match or more than one candidate — never guesses.
 */
export function matchCourierId(
  couriers: { id: string; name: string; phone: string }[],
  courierName: string | null | undefined,
  courierPhone: string | null | undefined,
): string | null {
  const name = normalizeCourierName(courierName);
  if (!name) return null;
  const phone = normalizeCourierPhone(courierPhone);
  const candidates = couriers.filter((c) => {
    if (normalizeCourierName(c.name) !== name) return false;
    return phone ? normalizeCourierPhone(c.phone) === phone : true;
  });
  return candidates.length === 1 ? candidates[0]!.id : null;
}
