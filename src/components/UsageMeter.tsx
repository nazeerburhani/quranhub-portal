import { Badge, Card } from "@/components/ui";
import type { UsageSummary } from "@/lib/types";

// Usage — P2P + Google Meet ONLY (owner order 20 Nov 07:39: keep only
// our own unlimited P2P and unlimited Meet; REMOVE the rest).
//
// Both providers are UNLIMITED and free with no card, so there is no
// free-minute limit, no progress bar, no warn badge and no hard cap
// anywhere on this card. Minutes are logged for the admin's records
// only — the card shows how much the portal was used this month and the
// split between the two providers. Nothing here can ever bill.
const PROVIDER_LABEL: Record<string, string> = {
  p2p: "P2P direct (our own calling)",
  meet: "Google Meet",
};

export default function UsageMeter({ summary }: { summary: UsageSummary }) {
  const byProvider = summary.by_provider;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-slate-500">
            Video minutes — {summary.month}
          </p>
          <p className="mt-1 text-3xl font-bold text-brand-800">
            {summary.minutes_used.toLocaleString()}{" "}
            <span className="text-lg font-semibold text-slate-400">min</span>
          </p>
        </div>
        <Badge tone="green">Unlimited — no limit, no bill</Badge>
      </div>

      <p className="mt-3 text-sm text-slate-500">
        {summary.classes_this_month} classes logged this month · Both P2P
        direct and Google Meet are unlimited and free — minutes are logged
        for the record only, never capped.
      </p>

      {byProvider ? (
        <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3">
          <p className="text-sm font-semibold text-slate-700">
            Minutes by provider this month
            {summary.total_minutes != null
              ? ` — ${summary.total_minutes.toLocaleString()} total`
              : ""}
          </p>
          {(["p2p", "meet"] as const).map((p) => (
            <p key={p} className="flex justify-between text-sm text-slate-600">
              <span>{PROVIDER_LABEL[p]}</span>
              <span>
                {(byProvider[p] ?? 0).toLocaleString()} min · Unlimited
              </span>
            </p>
          ))}
          <p className="text-xs text-slate-400">
            P2P direct connects the teacher and student straight to each
            other — no server minutes at all. Google Meet is unlimited for
            free 1-to-1 calls. Nothing here can ever bill.
          </p>
        </div>
      ) : null}
    </Card>
  );
}
