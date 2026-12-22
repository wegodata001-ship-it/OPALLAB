"use client";

import { BmmaCatalogScreen } from "@/components/inventory/BmmaCatalogScreen";
import { DoctorPartsScreen } from "@/components/inventory/DoctorPartsScreen";
import { DrillsScreen } from "@/components/inventory/DrillsScreen";
import { ImplantCatalogScreen } from "@/components/inventory/ImplantCatalogScreen";
import { InventoryReportsScreen } from "@/components/inventory/InventoryReportsScreen";
import { SimpleStockScreen } from "@/components/inventory/SimpleStockScreen";
import { TitaniumCatalogScreen } from "@/components/inventory/TitaniumCatalogScreen";
import { ZirconiaCatalogScreen } from "@/components/inventory/ZirconiaCatalogScreen";

/**
 * The lab's own category screen for a hub slug. Doctor stock renders these same screens; the page URL
 * makes their requests address the doctor's balances instead of the lab's.
 */
export function SharedInventoryCategory({ slug }: { slug: string }) {
  switch (slug) {
    case "zirconia":
      return <ZirconiaCatalogScreen />;
    case "drills":
      return <DrillsScreen />;
    case "clinic-materials":
      return <SimpleStockScreen kind="CLINIC_MATERIALS" title="מלאי חומרים למרפאה" />;
    case "implants":
      return <ImplantCatalogScreen />;
    case "doctor-parts":
      return <DoctorPartsScreen />;
    case "misc-materials":
      return <SimpleStockScreen kind="OTHER_MATERIALS" title="מלאי חומרים שונים" />;
    case "titanium":
      return <TitaniumCatalogScreen />;
    case "bmma":
      return <BmmaCatalogScreen />;
    case "reports":
      return <InventoryReportsScreen />;
    default:
      return <p className="py-16 text-center text-slate-500">קטגוריית מלאי לא נמצאה</p>;
  }
}
