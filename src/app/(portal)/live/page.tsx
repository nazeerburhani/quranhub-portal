"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import type { SessionUser } from "@/lib/types";
import LiveScreen from "@/components/LiveScreen";

// Admin Live screen — today's classes, presence, missed-class alerts.
// The heavy lifting lives in <LiveScreen /> (client) + /api/live.
export default function LivePage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser()
      .then((u) => {
        if (cancelled) return;
        if (!u) router.replace("/login");
        else if (u.role !== "admin") router.replace("/dashboard");
        else setUser(u);
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!user) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return <LiveScreen userId={user.id} userName={user.full_name} />;
}
