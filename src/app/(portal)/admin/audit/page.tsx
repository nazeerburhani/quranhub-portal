"use client";

// Admin audit log — newest first. Who did what, when (invite teacher, add
// student, create class, send report). The audit_log table exists since
// migration 001; the admin APIs write to it (see lib/audit.ts).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import type { AuditLogEntry, Profile, SessionUser } from "@/lib/types";

export default function AdminAuditPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [actorName, setActorName] = useState<Map<string, string>>(new Map());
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
        const { data } = await supabase
          .from("audit_log")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100);
        const entries = (data ?? []) as AuditLogEntry[];

        const actorIds = [...new Set(entries.map((e) => e.actor_id).filter(Boolean))] as string[];
        const actorName = new Map<string, string>();
        if (actorIds.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, full_name")
            .in("id", actorIds);
          for (const p of (profiles ?? []) as Pick<Profile, "id" | "full_name">[]) {
            actorName.set(p.id, p.full_name);
          }
        }
        if (cancelled) return;
        setEntries(entries);
        setActorName(actorName);
      } catch {
        if (!cancelled) setError("Could not load the audit log — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Audit log" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !entries) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        subtitle="Who did what, when — teacher invites, students added, classes created, reports sent. Newest first."
      />
      {entries.length === 0 ? (
        <EmptyState
          title="No audit entries yet"
          body="Actions the admin takes (inviting a teacher, adding a student, creating a class, sending a report) are recorded here."
        />
      ) : (
        <div className="space-y-2">
          {entries.map((e) => (
            <Card key={e.id} className="py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  {e.action}
                  <span className="ml-2 font-normal text-slate-500">
                    by {e.actor_id ? actorName.get(e.actor_id) ?? "Unknown" : "System"}
                  </span>
                </p>
                <p className="text-xs text-slate-400">
                  {new Date(e.created_at).toLocaleString([], {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
              {e.details && Object.keys(e.details).length > 0 ? (
                <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {JSON.stringify(e.details, null, 2)}
                </pre>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
