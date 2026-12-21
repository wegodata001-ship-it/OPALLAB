"use client";

import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { Courier } from "@/lib/types";

export type CourierLoginInfo = { username: string; isActive: boolean };

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || "הפעולה נכשלה");
  return body.data as T;
}

export function useCourierLogins(enabled: boolean) {
  const [logins, setLogins] = useState<Record<string, CourierLoginInfo>>({});
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void fetch("/api/couriers/logins", { credentials: "include" })
      .then((r) => readJson<{ logins: Record<string, CourierLoginInfo> }>(r))
      .then((d) => {
        if (!cancelled) setLogins(d.logins);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);
  return { logins, reload: () => setVersion((v) => v + 1) };
}

/** Admin: create / update the courier personal-area login (role COURIER). */
export function CourierLoginButton({
  courier,
  login,
  onSaved,
}: {
  courier: Courier;
  login: CourierLoginInfo | undefined;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const openModal = () => {
    setUsername(login?.username ?? "");
    setPassword("");
    setIsActive(login?.isActive ?? true);
    setError("");
    setOpen(true);
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await readJson(
        await fetch("/api/couriers/logins", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            courierId: courier.id,
            username: username.trim(),
            password: password || undefined,
            isActive,
          }),
        }),
      );
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "השמירה נכשלה");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={openModal}
        title={login ? `כניסה לאזור אישי: ${login.username}` : "יצירת כניסה לאזור אישי"}
        className={login?.isActive ? "border-emerald-300 text-emerald-700" : undefined}
      >
        <KeyRound className="h-3.5 w-3.5" />
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`אזור אישי לשליח · ${courier.name}`} className="max-w-sm">
        <div className="space-y-3 text-sm">
          <p className="text-xs text-slate-500">
            השליח יראה רק משלוחים שמשויכים אליו, בלי פרטי מטופל, מחיר או קבצים.
          </p>
          <div>
            <Label>שם משתמש</Label>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" autoComplete="off" />
          </div>
          <div>
            <Label>{login ? "סיסמה חדשה (השאירו ריק כדי לא לשנות)" : "סיסמה (לפחות 8 תווים)"}</Label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" autoComplete="new-password" />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="accent-opal-gold" />
            כניסה פעילה
          </label>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{error}</p>}
          <Button className="w-full" disabled={busy || !username.trim() || (!login && !password)} onClick={() => void save()}>
            שמירה
          </Button>
        </div>
      </Modal>
    </>
  );
}
