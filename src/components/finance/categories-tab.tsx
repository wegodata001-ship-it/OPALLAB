"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiGet, apiPatch, apiPost } from "@/lib/api/client";
import type { FinanceCategoryRow } from "@/lib/finance/finance-shared";

/** ADMIN / OWNER — expense categories. Categories are deactivated, never deleted (history keeps its label). */
export function CategoriesTab() {
  const [categories, setCategories] = useState<FinanceCategoryRow[]>([]);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await apiGet<{ categories: FinanceCategoryRow[] }>("/api/finance/categories");
      setCategories(d.categories);
    } catch (e) {
      setError(e instanceof Error ? e.message : "טעינה נכשלה");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "הפעולה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">קטגוריות הוצאה</CardTitle>
        <p className="text-xs text-slate-500">קטגוריה שאינה בשימוש ניתן להפוך ללא פעילה. היא לא נמחקת, וההוצאות הקיימות שומרות עליה.</p>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            void run(async () => {
              await apiPost("/api/finance/categories", { name: newName.trim(), sortOrder: categories.length });
              setNewName("");
            });
          }}
        >
          <Input placeholder="שם קטגוריה חדשה (לדוגמה: חומרים, שכירות, חשמל)" value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} />
          <Button type="submit" disabled={busy || !newName.trim()}>
            <Plus className="h-4 w-4" />
            הוסף
          </Button>
        </form>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {categories.length === 0 ? (
          <p className="text-sm text-slate-400">עדיין לא הוגדרו קטגוריות</p>
        ) : (
          <ul className="space-y-1.5">
            {categories.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
                {editing?.id === c.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await apiPatch(`/api/finance/categories/${c.id}`, { name: editing.name });
                        setEditing(null);
                      });
                    }}
                  >
                    <Input value={editing.name} maxLength={80} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} />
                    <Button type="submit" size="sm" disabled={busy}>
                      שמור
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>
                      סגור
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className={c.isActive ? "font-medium" : "text-slate-400 line-through"}>{c.name}</span>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing({ id: c.id, name: c.name })}>
                        שינוי שם
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void run(() => apiPatch(`/api/finance/categories/${c.id}`, { isActive: !c.isActive }))}
                      >
                        {c.isActive ? "השבת" : "הפעל מחדש"}
                      </Button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
