type SearchableOrder = {
  serialNumber: string;
  patient?: { name?: string | null; idNumber?: string | null } | null;
  doctor?: { name?: string | null } | null;
};

function norm(value: string | null | undefined): string {
  return (value ?? "").toLocaleLowerCase("he").replace(/\s+/g, " ").trim();
}

/**
 * One search box: patient name, patient ID (ת.ז), doctor name or serial — partial, case-insensitive.
 * Patient ID only matches when it is present in the (already permission-filtered) order data.
 */
export function matchesOrderSearch(order: SearchableOrder, query: string, doctorNameOverride?: string | null): boolean {
  const q = norm(query);
  if (!q) return true;
  const idQuery = q.replace(/[\s-]+/g, "");
  const doctorName = norm(doctorNameOverride ?? order.doctor?.name);
  if (norm(order.serialNumber).includes(q)) return true;
  if (norm(order.patient?.name).includes(q)) return true;
  if (doctorName.includes(q)) return true;
  const idNumber = order.patient?.idNumber?.replace(/[\s-]+/g, "") ?? "";
  return Boolean(idQuery && idNumber && idNumber.toLocaleLowerCase().includes(idQuery));
}

export const ORDER_SEARCH_PLACEHOLDER = "חיפוש לפי שם מטופל, ת.ז מטופל או שם רופא";
