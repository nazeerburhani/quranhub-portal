// /auth/callback — Supabase OAuth callback.
// Exchanges the ?code= param for a session in the browser, then sends
// the user to their dashboard. (No sign-in page initiates Supabase OAuth
// today — login is email/password only; the Google OAuth callback that
// exists in the old code is the Calendar/Meet one, which needs the
// client secret and cannot run in a static build. This page exists so a
// Supabase OAuth flow can be wired up later without a server route.)
"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClientBrowser } from "@/lib/supabase-browser";

function AuthCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const code = searchParams.get("code");
      const oauthError = searchParams.get("error_description") ?? searchParams.get("error");
      if (oauthError) {
        setError(`Sign-in failed: ${oauthError}`);
        return;
      }
      if (!code) {
        setError("No authorisation code was returned. Please sign in again.");
        return;
      }
      const supabase = createClientBrowser();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        setError(`Could not complete sign-in: ${error.message}`);
        return;
      }
      router.replace("/dashboard");
    })();
  }, [router, searchParams]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-emerald-50 px-4">
        <div className="w-full max-w-md rounded-3xl bg-white p-8 text-center shadow-xl">
          <h1 className="text-xl font-bold text-slate-900">Sign-in failed</h1>
          <p className="mt-2 text-sm text-slate-600">{error}</p>
          <a
            href="/login"
            className="mt-4 inline-block rounded-xl bg-brand-700 px-4 py-2.5 font-semibold text-white hover:bg-brand-800"
          >
            Back to sign in
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-emerald-50 px-4">
      <p className="text-sm text-slate-500">Completing sign-in…</p>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-emerald-50 px-4">
          <p className="text-sm text-slate-500">Completing sign-in…</p>
        </div>
      }
    >
      <AuthCallbackInner />
    </Suspense>
  );
}
