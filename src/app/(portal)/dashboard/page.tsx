"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";

// /dashboard routes each role to its own home page.
export default function DashboardPage() {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser()
      .then((user) => {
        if (cancelled) return;
        if (!user) router.replace("/login");
        else if (user.role === "admin") router.replace("/admin");
        else if (user.role === "teacher") router.replace("/teacher");
        else router.replace("/parent");
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center">
      <p className="text-sm text-slate-500">Loading…</p>
    </div>
  );
}
