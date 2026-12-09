"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import type { SessionUser } from "@/lib/types";
import Sidebar from "@/components/Sidebar";
import Topbar from "@/components/Topbar";

// Portal shell: sidebar (role-scoped) + topbar + content. Static export has
// no middleware, so this layout is the auth guard: it loads the session on
// mount and sends signed-out users to /login.
export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser()
      .then((u) => {
        if (cancelled) return;
        if (!u) {
          router.replace("/login");
          return;
        }
        setUser(u);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar role={user.role} name={user.full_name} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title="QuranHub Portal" name={user.full_name} role={user.role} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
        <footer className="border-t border-emerald-100 px-6 py-4 text-center text-xs text-slate-400">
          QuranHub — Online Quran Academy · WhatsApp +1 917 722 5120 · quranhub.online ·
          info@quranhub.online
        </footer>
      </div>
    </div>
  );
}
