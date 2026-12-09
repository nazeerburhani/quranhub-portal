// Change my own password — signed in, no email involved.
// (The admin can also generate a reset link for anyone from /admin/accounts.)
"use client";

import { useState } from "react";
import { Card, PageHeader, PrimaryButton } from "@/components/ui";
import { createClientBrowser } from "@/lib/supabase-browser";

const inputCls =
  "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100";

export default function ChangePasswordPage() {
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirm) {
      setError("The two passwords do not match");
      return;
    }
    setBusy(true);
    try {
      // Direct browser call (was POST /api/auth/password, which did the
      // same supabase.auth.updateUser server-side). No email involved.
      const supabase = createClientBrowser();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(`Could not change your password: ${error.message}`);
      setNotice("Your password has been changed.");
      setNewPassword("");
      setConfirm("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change your password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Change password" subtitle="Set a new password for your portal account." />
      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}
      <Card>
        <form onSubmit={onSubmit} className="max-w-md space-y-4">
          <div>
            <label htmlFor="pw-new" className="text-sm font-medium text-slate-700">
              New password
            </label>
            <input
              id="pw-new"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="pw-confirm" className="text-sm font-medium text-slate-700">
              Repeat new password
            </label>
            <input
              id="pw-confirm"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className={inputCls}
            />
          </div>
          <PrimaryButton type="submit" disabled={busy}>
            {busy ? "Saving…" : "Change password"}
          </PrimaryButton>
        </form>
      </Card>
    </div>
  );
}
