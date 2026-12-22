"use client";

import Link from "next/link";
import { ChevronLeft, FlaskConical, Stethoscope } from "lucide-react";
import { Header } from "@/components/layout/sidebar";

const OPTIONS = [
  { href: "/inventory/lab", title: "מלאי מעבדה", description: "המלאי של המעבדה — זירקונים, שתלים, חומרים ועוד", icon: FlaskConical },
  { href: "/inventory/doctors", title: "מלאי רופאים", description: "מלאי נפרד לכל רופא — בחירת רופא וניהול המלאי שלו", icon: Stethoscope },
];

export default function InventoryChooserPage() {
  return (
    <>
      <Header title="מלאי" description="בחרו איזה מלאי לנהל" />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {OPTIONS.map((option) => {
          const Icon = option.icon;
          return (
            <Link
              key={option.href}
              href={option.href}
              className="group flex min-h-[12rem] items-center gap-5 rounded-3xl border border-slate-200 bg-white p-8 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-opal-gold hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-opal-gold"
            >
              <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-3xl bg-slate-900 text-opal-gold shadow-sm transition group-hover:bg-slate-800">
                <Icon className="h-10 w-10" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-2xl font-bold text-slate-900">{option.title}</span>
                <span className="mt-2 block text-sm text-slate-500">{option.description}</span>
              </span>
              <ChevronLeft className="h-6 w-6 shrink-0 text-opal-gold transition duration-200 group-hover:-translate-x-1" />
            </Link>
          );
        })}
      </div>
    </>
  );
}
