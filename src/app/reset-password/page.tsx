// Set a new password — the landing page for a password-reset link.
// The link (from the admin, or from an emailed Supabase recovery link
// once SMTP is configured) carries a session in the URL hash; the
// Supabase browser client picks it up automatically, after which
// updateUser sets the new password. No email is sent from this page.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const supabase = createClientBrowser();
    // The recovery link puts the session in the URL hash; getSession
    // resolves once the client has processed it.
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setReady(!!data.session);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) setReady(!!session);
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);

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
      const supabase = createClientBrowser();
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
      setNotice("Your password has been set. You can sign in now.");
      setTimeout(() => router.push("/login"), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set your password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">Set a new password</h1>
        {!ready ? (
          <p className="mt-3 text-sm leading-relaxed text-slate-700">
            Checking your reset link… If this message stays, the link has expired — ask the admin
            for a fresh one.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            {error ? (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
            ) : null}
            {notice ? (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
            ) : null}
            <div>
              <label htmlFor="rp-new" className="text-sm font-medium text-slate-700">
                New password
              </label>
              <input
                id="rp-new"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
              />
            </div>
            <div>
              <label htmlFor="rp-confirm" className="text-sm font-medium text-slate-700">
                Repeat new password
              </label>
              <input
                id="rp-confirm"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-brand-700 px-4 py-2.5 font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Set new password"}
            </button>
          </form>
        )}
        <p className="mt-6 text-sm">
          <Link href="/login" className="font-semibold text-brand-700 underline">
            ← Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
