"use client";

import { useState } from "react";
import { Header } from "@/components/layout/sidebar";
import { IncomesTab } from "@/components/finance/incomes-tab";
import { ExpensesTab } from "@/components/finance/expenses-tab";
import { ReportTab } from "@/components/finance/report-tab";
import { CategoriesTab } from "@/components/finance/categories-tab";
import { canAccessFinance, canManageFinanceSettings } from "@/lib/permissions";
import { useApp } from "@/providers/AppProvider";
import { cn } from "@/lib/utils";

type Tab = "incomes" | "expenses" | "report" | "categories";

export default function FinancePage() {
  const { currentUser } = useApp();
  const [tab, setTab] = useState<Tab>("incomes");

  if (!currentUser || !canAccessFinance(currentUser)) {
    return <p className="py-20 text-center text-slate-500">אין הרשאה לאזור הכספים</p>;
  }
  const isFinanceAdmin = canManageFinanceSettings(currentUser);
  const canModify = (createdByUserId: string) => isFinanceAdmin || createdByUserId === currentUser.id;

  const tabs: { key: Tab; label: string }[] = [
    { key: "incomes", label: "הכנסות" },
    { key: "expenses", label: "הוצאות" },
    { key: "report", label: "דוח הכנסות והוצאות" },
    ...(isFinanceAdmin ? [{ key: "categories" as const, label: "קטגוריות" }] : []),
  ];

  return (
    <>
      <Header title="כספים — הכנסות והוצאות" description="תזרים תפעולי: כסף שהתקבל ושולם בפועל. נפרד מכרטסות הרופאים ואינו משנה אותן." />
      <div className="mb-6 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={cn(
              "rounded-xl px-5 py-2.5 text-sm font-medium transition-all",
              tab === t.key ? "bg-opal-gold text-white shadow-md" : "border bg-white text-slate-600 hover:bg-slate-50",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "incomes" && <IncomesTab canModify={canModify} />}
      {tab === "expenses" && <ExpensesTab canModify={canModify} />}
      {tab === "report" && <ReportTab />}
      {tab === "categories" && isFinanceAdmin && <CategoriesTab />}
    </>
  );
}
