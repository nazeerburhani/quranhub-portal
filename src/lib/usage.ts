// Video usage — P2P + Google Meet ONLY (owner order 20 Nov 07:39:
// keep only our own unlimited P2P and unlimited Meet; REMOVE the rest).
//
// Both providers are UNLIMITED and free with no card, so there are no
// free-minute limits, no hard caps and no refusal point anywhere in this
// file. Minutes are still LOGGED (to `usage_minutes`, see migration 001)
// so the admin can see how much the portal is used — the Usage page
// shows totals, never a limit. The old metered providers (LiveKit Cloud,
// Agora, Stream, Daily.co, 100ms, self-hosted SFU) and all their caps
// were removed 20 Nov 2026; see PROVIDERS.md.
import { createClientBrowser } from "./supabase-browser";
import type { UsageSummary } from "./types";

/** The only two video providers: our own P2P calling and Google Meet. */
export type VideoProvider = "p2p" | "meet";

export function monthKey(d: Date = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Minutes logged in `usage_minutes` for a month. Pass a provider to count
 *  only that provider's minutes; without one, all providers are counted. */
export async function getMinutesUsedThisMonth(
  month: string = monthKey(),
  provider?: VideoProvider,
): Promise<number> {
  const supabase = createClientBrowser();
  let query = supabase.from("usage_minutes").select("minutes").eq("month", month);
  if (provider) query = query.eq("provider", provider);
  const { data } = await query;
  return (data ?? []).reduce((sum, r) => sum + (r.minutes ?? 0), 0);
}

/** Minutes per provider for a month ({ p2p, meet }). Rows logged under a
 *  removed provider name (before the 20 Nov 2026 strip) are ignored here
 *  — they stay in the table as history but count for no live provider. */
export async function getMinutesByProvider(
  month: string = monthKey(),
): Promise<Record<VideoProvider, number>> {
  const supabase = createClientBrowser();
  const { data } = await supabase
    .from("usage_minutes")
    .select("minutes, provider")
    .eq("month", month);
  const out: Record<VideoProvider, number> = { p2p: 0, meet: 0 };
  for (const row of data ?? []) {
    const p = (row as { provider?: string }).provider as VideoProvider | undefined;
    if (p === "p2p" || p === "meet") {
      out[p] += (row as { minutes?: number }).minutes ?? 0;
    }
  }
  return out;
}

/** Record minutes for a finished class/call (called by POST /api/usage).
 *  `provider` is the provider the session actually ran on — the caller
 *  (classroom / call screen) passes it. Defaults to "p2p". */
export async function logMinutes(opts: {
  classId?: string | null;
  minutes: number;
  kind: "class" | "call";
  provider?: VideoProvider;
}): Promise<void> {
  const supabase = createClientBrowser();
  await supabase.from("usage_minutes").insert({
    month: monthKey(),
    class_id: opts.classId ?? null,
    minutes: Math.max(1, Math.round(opts.minutes)),
    kind: opts.kind,
    provider: opts.provider ?? "p2p",
  });
}

/**
 * Usage summary for the admin Usage page. Both providers are unlimited,
 * so minutes_limit is 0 (unlimited), percent_used is 0 and warn_80 is
 * false — the page shows totals and the per-provider split instead of a
 * meter against a limit. Nothing here can ever bill.
 */
export async function getUsageSummary(month: string = monthKey()): Promise<UsageSummary> {
  const byProvider = await getMinutesByProvider(month);
  const supabase = createClientBrowser();
  const { count } = await supabase
    .from("attendance")
    .select("id", { count: "exact", head: true })
    .gte("date", `${month}-01`)
    .lt("date", `${month}-31`);

  const totalMinutes = Object.values(byProvider).reduce((a, b) => a + b, 0);
  return {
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
  };
}
