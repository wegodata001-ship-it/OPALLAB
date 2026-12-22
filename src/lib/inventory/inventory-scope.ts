/**
 * Which stock an inventory page shows, read from its URL. The lab screens are shared by every scope:
 * `/inventory/<slug>` is the lab, `/inventory/doctors/<id>/<slug>` is that doctor's stock as staff see it,
 * and `/portal/inventory/<slug>` is the signed-in doctor's own stock.
 */
export type InventoryScope =
  | { kind: "lab"; base: "/inventory"; hubHref: "/inventory/lab" }
  | { kind: "doctor"; doctorId: string; base: string; hubHref: string }
  | { kind: "portal"; base: "/portal/inventory"; hubHref: "/portal/inventory" };

export const LAB_SCOPE: InventoryScope = { kind: "lab", base: "/inventory", hubHref: "/inventory/lab" };

export function inventoryScopeFromPath(pathname: string): InventoryScope {
  const doctor = /^\/inventory\/doctors\/([^/?#]+)/.exec(pathname);
  if (doctor) {
    const base = `/inventory/doctors/${doctor[1]}`;
    return { kind: "doctor", doctorId: decodeURIComponent(doctor[1]!), base, hubHref: base };
  }
  if (pathname === "/portal/inventory" || pathname.startsWith("/portal/inventory/")) {
    return { kind: "portal", base: "/portal/inventory", hubHref: "/portal/inventory" };
  }
  return LAB_SCOPE;
}

const SCOPED_ENDPOINTS = new Set(
  ["implants", "zirconia", "titanium", "bmma", "drills", "simple-stock", "doctor-parts", "counts", "reports", "fill-table", "catalog-add"].map((name) => `/api/inventory/${name}`),
);

/** Adds the owner to a category API URL; every other URL passes through unchanged. */
export function scopedInventoryUrl(url: string, scope: InventoryScope): string {
  if (scope.kind === "lab") return url;
  const [path, query = ""] = url.split("?", 2) as [string, string?];
  if (!SCOPED_ENDPOINTS.has(path)) return url;
  const params = new URLSearchParams(query);
  if (scope.kind === "doctor") params.set("doctorId", scope.doctorId);
  else params.set("owner", "1");
  return `${path}?${params.toString()}`;
}

/** Lab links inside the shared screens, moved into the current scope. */
export function scopedInventoryHref(href: string, scope: InventoryScope): string {
  if (scope.kind === "lab") return href;
  if (href === "/inventory/lab" || href === "/inventory") return scope.hubHref;
  const slug = /^\/inventory\/([^/?#]+)$/.exec(href)?.[1];
  return slug ? `${scope.base}/${slug}` : href;
}

export function currentInventoryScope(): InventoryScope {
  return typeof window === "undefined" ? LAB_SCOPE : inventoryScopeFromPath(window.location.pathname);
}

/** `fetch` for the shared inventory screens: the page URL decides whose stock the request addresses. */
export function inventoryFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(scopedInventoryUrl(input, currentInventoryScope()), init);
}

export const INVENTORY_CHANGED_EVENT = "opal-inventory-changed";

/** Tells every inventory screen on the page to reload the balances that were just saved. */
export function notifyInventoryChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(INVENTORY_CHANGED_EVENT));
}
