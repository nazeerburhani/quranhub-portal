"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { computeStatus, tzToday } from "@/lib/live";
import { Badge, Card, EmptyState, PageHeader, PrimaryButton } from "@/components/ui";
import type { ClassSession, NotificationItem } from "@/lib/types";
import type { LiveClass, LiveClassStatus } from "@/lib/live";

// Admin Live screen — the old GET /api/live + GET /api/alerts/missed
// logic, run directly against Supabase under the signed-in admin's RLS.

interface PresencePerson {
  user_id: string;
  name: string;
  role: string;
}

const STATUS_TONE: Record<LiveClassStatus, "green" | "gold" | "red" | "slate" | "blue"> = {
  live: "green",
  upcoming: "blue",
  completed: "slate",
  missed: "red",
  cancelled: "slate",
};

const STATUS_LABEL: Record<LiveClassStatus, string> = {
  live: "● Live now",
  upcoming: "Upcoming",
  completed: "Completed",
  missed: "Missed",
  cancelled: "Cancelled",
};

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export default function LiveScreen({
  userId,
  userName,
}: {
  userId: string;
  userName: string;
}) {
  const [classes, setClasses] = useState<LiveClass[]>([]);
  const [alerts, setAlerts] = useState<NotificationItem[]>([]);
  const [online, setOnline] = useState<PresencePerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in");
      if (user.role !== "admin") throw new Error("Admin only");
      const supabase = createClientBrowser();
      const now = new Date();

      const { data: classes, error } = await supabase
        .from("classes")
        .select("*")
        .neq("status", "cancelled")
        .order("start_time");
      if (error) throw new Error(`Could not load classes: ${error.message}`);
      const all = (classes ?? []) as ClassSession[];

      // Keep only classes whose weekly slot falls on today in their own timezone.
      const todays = all.filter(
        (c) => tzToday(c.timezone || "Asia/Karachi", now).dow === c.day_of_week,
      );

      const teacherIds = [...new Set(todays.map((c) => c.teacher_id))];
      const studentIds = [...new Set(todays.map((c) => c.student_id))];
      const { data: teacherProfiles } = teacherIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", teacherIds)
        : { data: [] as { id: string; full_name: string }[] };
      const { data: students } = studentIds.length
        ? await supabase.from("students").select("id, full_name, parent_id").in("id", studentIds)
        : { data: [] as { id: string; full_name: string; parent_id: string }[] };
      const teacherName = new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name]));
      const studentMap = new Map((students ?? []).map((s) => [s.id, s]));

      const classIds = todays.map((c) => c.id);
      const { data: attendance } = classIds.length
        ? await supabase.from("attendance").select("class_id, date").in("class_id", classIds)
        : { data: [] as { class_id: string; date: string }[] };
      const attendedKeys = new Set(
        (attendance ?? []).map((a) => `${a.class_id}|${a.date}`),
      );

      const liveClasses: LiveClass[] = todays.map((c) => {
        const { date } = tzToday(c.timezone || "Asia/Karachi", now);
        const computed = computeStatus(c, attendedKeys.has(`${c.id}|${date}`), now);
        const student = studentMap.get(c.student_id);
        return {
          id: c.id,
          title: c.title,
          teacher_id: c.teacher_id,
          teacher_name: teacherName.get(c.teacher_id) ?? null,
          student_id: c.student_id,
          student_name: student?.full_name ?? null,
          parent_id: student?.parent_id ?? null,
          day_of_week: c.day_of_week,
          start_time: c.start_time,
          duration_min: c.duration_min,
          timezone: c.timezone || "Asia/Karachi",
          date: computed.date,
          start_iso: computed.start.toISOString(),
          end_iso: computed.end.toISOString(),
          status: computed.status,
        };
      });

      const { data: alerts } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", user.id)
        .eq("kind", "missed_class")
        .order("created_at", { ascending: false })
        .limit(20);

      setClasses(liveClasses);
      setAlerts((alerts ?? []) as NotificationItem[]);
      setError(null);
      setLastRefresh(new Date().toLocaleTimeString("en-GB"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load live classes");
    } finally {
      setLoading(false);
    }
  }, []);

  // Live data + Realtime presence on the "portal-presence" channel.
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);

    const supabase = createClientBrowser();
    const channel = supabase.channel("portal-presence", {
      config: { presence: { key: userId } },
    });
    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState() as Record<string, { user_id: string; name: string; role: string }[]>;
        const people: PresencePerson[] = Object.values(state)
          .flat()
          .map((p) => ({ user_id: p.user_id, name: p.name, role: p.role }));
        setOnline(people);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({ user_id: userId, name: userName, role: "admin" });
        }
      });

    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [load, userId, userName]);

  // Missed-class scan — the old GET /api/alerts/missed logic (manual
  // admin call), run directly against Supabase. Any class whose start
  // time passed more than 10 minutes ago with no attendance row and not
  // completed/cancelled gets ONE `missed_class` notification for the
  // admin (deduped per class + date).
  async function runMissedScan() {
    setScanning(true);
    try {
      const user = await getSessionUserBrowser();
      if (!user) throw new Error("Not signed in");
      if (user.role !== "admin") throw new Error("Admin only");
      const supabase = createClientBrowser();
      const now = new Date();

      const { data: classes, error } = await supabase
        .from("classes")
        .select("*")
        .neq("status", "cancelled");
      if (error) throw new Error(`Could not load classes: ${error.message}`);
      const all = (classes ?? []) as ClassSession[];
      const todays = all.filter(
        (c) => tzToday(c.timezone || "Asia/Karachi", now).dow === c.day_of_week,
      );
      if (todays.length === 0) {
        setAlerts([]);
        return;
      }

      const classIds = todays.map((c) => c.id);
      const { data: attendance } = await supabase
        .from("attendance")
        .select("class_id, date")
        .in("class_id", classIds);
      const attendedKeys = new Set(
        (attendance ?? []).map((a) => `${a.class_id}|${a.date}`),
      );

      const todayStartUtc = new Date(now);
      todayStartUtc.setUTCHours(0, 0, 0, 0);
      const { data: existing } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", user.id)
        .eq("kind", "missed_class")
        .gte("created_at", todayStartUtc.toISOString());
      const existingByLink = new Map(
        ((existing ?? []) as NotificationItem[]).map((n) => [n.link ?? "", n]),
      );

      const teacherIds = [...new Set(todays.map((c) => c.teacher_id))];
      const studentIds = [...new Set(todays.map((c) => c.student_id))];
      const { data: teacherProfiles } = teacherIds.length
        ? await supabase.from("profiles").select("id, full_name").in("id", teacherIds)
        : { data: [] as { id: string; full_name: string }[] };
      const { data: students } = studentIds.length
        ? await supabase.from("students").select("id, full_name").in("id", studentIds)
        : { data: [] as { id: string; full_name: string }[] };
      const teacherName = new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name]));
      const studentName = new Map((students ?? []).map((s) => [s.id, s.full_name]));

      const alerts: NotificationItem[] = [];
      for (const cls of todays) {
        const { date } = tzToday(cls.timezone || "Asia/Karachi", now);
        const { status, start } = computeStatus(
          cls,
          attendedKeys.has(`${cls.id}|${date}`),
          now,
        );
        if (status !== "missed") continue;
        // Grace period: only alert once the class is 10+ minutes overdue.
        if (now.getTime() - start.getTime() < 10 * 60_000) continue;

        const link = `/live?class=${cls.id}`;
        const already = existingByLink.get(link);
        if (already) {
          alerts.push(already);
          continue;
        }

        const teacher = teacherName.get(cls.teacher_id) ?? "A teacher";
        const student = studentName.get(cls.student_id) ?? "a student";
        const { data: inserted, error: insertErr } = await supabase
          .from("notifications")
          .insert({
            user_id: user.id,
            kind: "missed_class",
            title: `Missed class: ${cls.title}`,
            body: `${teacher} did not start the ${cls.start_time} class with ${student} (${date}). No attendance was recorded.`,
            link,
            read: false,
          })
          .select("*")
          .single();
        if (insertErr || !inserted) continue;
        alerts.push(inserted as NotificationItem);
        existingByLink.set(link, inserted as NotificationItem);
      }

      alerts.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      setAlerts(alerts);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  }

  async function markRead(id: string) {
    try {
      const user = await getSessionUserBrowser();
      if (!user) return;
      const supabase = createClientBrowser();
      await supabase
        .from("notifications")
        .update({ read: true })
        .eq("id", id)
        .eq("user_id", user.id);
    } catch {
      // Marking read is best-effort — the row stays unread on failure.
    }
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, read: true } : a)));
  }

  const onlineIds = new Set(online.map((p) => p.user_id));
  const counts = {
    live: classes.filter((c) => c.status === "live").length,
    upcoming: classes.filter((c) => c.status === "upcoming").length,
    completed: classes.filter((c) => c.status === "completed").length,
    missed: classes.filter((c) => c.status === "missed").length,
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live classes"
        subtitle="Every class today — who is teaching, who is online, and what was missed."
        actions={
          <PrimaryButton onClick={runMissedScan} disabled={scanning}>
            {scanning ? "Checking…" : "Check for missed classes"}
          </PrimaryButton>
        }
      />

      {error ? (
        <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}

      {/* Status summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Live now", counts.live, "green"],
            ["Upcoming", counts.upcoming, "blue"],
            ["Completed", counts.completed, "slate"],
            ["Missed", counts.missed, "red"],
          ] as const
        ).map(([label, n, tone]) => (
          <Card key={label} className="py-4">
            <p className="text-sm font-medium text-slate-500">{label}</p>
            <p className="mt-1 text-3xl font-bold text-brand-800">{n}</p>
          </Card>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading today&apos;s classes…</p>
      ) : classes.length === 0 ? (
        <EmptyState
          title="No classes scheduled today"
          body="Classes appear here on the day of the week they are scheduled for."
        />
      ) : (
        <Card>
          <h2 className="mb-3 text-lg font-semibold text-slate-800">Today&apos;s classes</h2>
          <ul className="divide-y divide-slate-100">
            {classes.map((c) => {
              const teacherOnline = onlineIds.has(c.teacher_id);
              const studentOnline = c.parent_id ? onlineIds.has(c.parent_id) : false;
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800">{c.title}</p>
                    <p className="text-sm text-slate-500">
                      {formatTime(c.start_iso)} – {formatTime(c.end_iso)} ·{" "}
                      {c.duration_min} min · {c.teacher_name ?? "Unknown teacher"} →{" "}
                      {c.student_name ?? "Unknown student"}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Teacher: {teacherOnline ? "🟢 online" : "⚪ offline"} · Student
                      (via parent): {studentOnline ? "🟢 online" : "⚪ offline"}
                    </p>
                  </div>
                  <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                  {c.status === "live" || c.status === "upcoming" ? (
                    <>
                      <Link
                        href={`/classroom?id=${c.id}`}
                        className="rounded-xl bg-brand-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-800"
                        title="Join with camera + mic on, as a participant — the teacher and student can see and hear you"
                      >
                        Join as participant
                      </Link>
                      <Link
                        href={`/classroom?id=${c.id}&observe=1`}
                        className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                        title="Join silently — camera + mic off, nobody sees you join"
                      >
                        Observe silently
                      </Link>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Who is online right now */}
      <Card>
        <h2 className="mb-3 text-lg font-semibold text-slate-800">
          Online now ({online.length})
        </h2>
        {online.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nobody is online right now. Presence updates live when teachers, parents
            or students open the portal.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {online.map((p) => (
              <li
                key={p.user_id}
                className="flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-sm"
              >
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                <span className="font-medium text-slate-700">{p.name}</span>
                <span className="text-xs capitalize text-slate-400">{p.role}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Missed-class alerts */}
      <Card>
        <h2 className="mb-3 text-lg font-semibold text-slate-800">Missed-class alerts</h2>
        {alerts.length === 0 ? (
          <p className="text-sm text-slate-500">
            No missed classes so far. If a class starts and the teacher never joins,
            an alert appears here (and in your notifications).
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {alerts.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 py-3">
                <div>
                  <p className={`font-semibold ${a.read ? "text-slate-500" : "text-red-700"}`}>
                    {a.read ? "" : "🔴 "}
                    {a.title}
                  </p>
                  <p className="text-sm text-slate-500">{a.body}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {new Date(a.created_at).toLocaleString("en-GB")}
                  </p>
                </div>
                {!a.read ? (
                  <button
                    onClick={() => markRead(a.id)}
                    className="shrink-0 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Mark read
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {lastRefresh ? (
        <p className="text-xs text-slate-400">Last refreshed {lastRefresh} · auto-refreshes every minute.</p>
      ) : null}
    </div>
  );
}
