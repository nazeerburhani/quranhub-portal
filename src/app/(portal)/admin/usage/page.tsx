"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Card, PageHeader } from "@/components/ui";
import UsageMeter from "@/components/UsageMeter";
import type { SessionUser, UsageSummary } from "@/lib/types";

// Admin usage — the free video stack, P2P + Google Meet ONLY (owner
// order 20 Nov 07:39). Both providers are UNLIMITED and free with no
// card, so there are no limits, no caps and no refusal point — minutes
// are logged for the admin's records only. Client component, admin only.
// The summary query is reproduced here from lib/usage.ts getUsageSummary
// (that helper uses the server client, so it cannot run in the browser):
// usage_minutes for the month, split by provider, + attendance count.
export default function AdminUsagePage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const u = await getSessionUserBrowser();
      if (cancelled) return;
      if (!u) {
        router.replace("/login");
        return;
      }
      if (u.role !== "admin") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      try {
        const supabase = createClientBrowser();
        const now = new Date();
        const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
        const { data } = await supabase
          .from("usage_minutes")
          .select("minutes, provider")
          .eq("month", month);
        const byProvider: Record<"p2p" | "meet", number> = { p2p: 0, meet: 0 };
        for (const row of (data ?? []) as { provider?: string; minutes?: number }[]) {
          if (row.provider === "p2p" || row.provider === "meet") {
            byProvider[row.provider] += row.minutes ?? 0;
          }
        }
        const { count } = await supabase
          .from("attendance")
          .select("id", { count: "exact", head: true })
          .gte("date", `${month}-01`)
          .lt("date", `${month}-31`);
        const totalMinutes = byProvider.p2p + byProvider.meet;
        if (cancelled) return;
        setSummary({
          month,
          minutes_used: totalMinutes,
          minutes_limit: 0,
          percent_used: 0,
          warn_80: false,
          classes_this_month: count ?? 0,
          provider: "p2p",
          hard_cap_minutes: null,
          by_provider: byProvider,
          total_minutes: totalMinutes,
        });
      } catch {
        if (!cancelled) setError("Could not load usage — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Usage" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !summary) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usage"
        subtitle="Unlimited video — P2P direct (our own calling, no server minutes) first, then Google Meet as the fallback and per-class choice. Both are unlimited and free with no card. Minutes are logged for the record only — nothing here can ever bill."
      />

      <UsageMeter summary={summary} />

      <Card>
        <h2 className="mb-2 text-lg font-semibold text-slate-800">How it works</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>Every minute of a class counts for every person in it — a 30-minute 1-to-1 class uses 60 minutes. P2P direct and Google Meet classes are unlimited, so their minutes are logged but never capped.</li>
          <li>P2P direct: no server minutes at all — the teacher and the student connect browser-to-browser. If the direct connection fails, the class switches to Google Meet automatically (a Meet link is created on demand when the class has none).</li>
          <li>Minutes are logged automatically when a class or call finishes, against the provider it ran on.</li>
          <li>There is no automatic billing anywhere in this portal — both providers are unlimited and free. Do not add a payment method to any video service without the owner&apos;s explicit approval.</li>
        </ul>
      </Card>
    </div>
  );
}
