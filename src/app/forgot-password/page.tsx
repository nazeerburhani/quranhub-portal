// Forgot password — the user enters their email and Supabase Auth sends
// a reset link (resetPasswordForEmail, path 2 of the old
// POST /api/auth/forgot-password route — the Zoho SMTP path dies in the
// static build). The page never claims an email was sent when it was not.
// When nothing can be sent, the fallback is the admin on WhatsApp, who
// can generate a link from /admin/accounts.
"use client";

import { useState } from "react";
import Link from "next/link";
import { createClientBrowser } from "@/lib/supabase-browser";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<"sent" | "failed" | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const supabase = createClientBrowser();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw new Error(error.message);
      setResult("sent");
    } catch (err) {
      // Supabase Auth email sending is not configured in the project, or
      // the address is unknown — fall back to the admin, honestly.
      setError(err instanceof Error ? err.message : "Could not send a reset email");
      setResult("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">Forgot your password?</h1>
        {result === "sent" ? (
          <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm leading-relaxed text-emerald-800">
            If an account exists with this email, a reset link was sent — check your inbox (and
            spam folder). It can take a few minutes to arrive.
          </p>
        ) : result === "failed" ? (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-800">
            We could not send a reset email right now. Please ask the academy admin — Nazeer
            Ahmad — for a reset link. He can generate one for your account in a moment and send
            it to you on WhatsApp.
          </p>
        ) : (
          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            {error ? (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
            ) : null}
            <div>
              <label htmlFor="fp-email" className="text-sm font-medium text-slate-700">
                Your email address
              </label>
              <input
                id="fp-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
                placeholder="you@example.com"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-brand-700 px-4 py-2.5 font-semibold text-white hover:bg-brand-800 disabled:opacity-50"
            >
              {busy ? "Sending…" : "Send reset link"}
            </button>
          </form>
        )}
        <p className="mt-3 text-sm leading-relaxed text-slate-700">
          WhatsApp:{" "}
          <a
            className="font-semibold text-brand-700 underline"
            href="https://wa.me/19177225120"
            target="_blank"
            rel="noreferrer"
          >
            +1 917 722 5120
          </a>
        </p>
        <p className="mt-6 text-sm">
          <Link href="/login" className="font-semibold text-brand-700 underline">
            ← Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
