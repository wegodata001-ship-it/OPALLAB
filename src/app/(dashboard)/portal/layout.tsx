"use client";

import type { ReactNode } from "react";
import { Stethoscope } from "lucide-react";
import { PortalNav, useDoctorPortalData } from "@/components/portal/portal-shared";

export default function PortalLayout({ children }: { children: ReactNode }) {
  const { doctor } = useDoctorPortalData();
  if (!doctor) {
    return (
      <div className="py-20 text-center text-slate-500">
        <Stethoscope className="mx-auto mb-3 h-12 w-12 opacity-30" />
        <p className="font-medium">פורטל זה מיועד לרופאים בלבד</p>
        <p className="mt-1 text-sm">התחבר עם חשבון רופא</p>
      </div>
    );
  }
  return (
    <div dir="rtl">
      <PortalNav />
      {children}
    </div>
  );
}
