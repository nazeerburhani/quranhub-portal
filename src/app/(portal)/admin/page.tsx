"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui";
import type { ClassSession, NotificationItem, Profile, SessionUser, Student } from "@/lib/types";

// Admin home: stat cards, today's classes, recent missed-class alerts.
// Client component — reads with the browser client under the admin's session.
function tzToday(tz: string, now: Date): { date: string; dow: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return { date, dow: new Date(`${date}T12:00:00Z`).getUTCDay() };
}

function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(guess));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
    const diff = asUtc - guess;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Loaded {
  teacherCount: number;
  studentCount: number;
  reportCount: number;
  todays: ClassSession[];
  teacherName: Map<string, string>;
  studentName: Map<string, string>;
  attendedKeys: Set<string>;
  alerts: NotificationItem[];
  now: Date;
  monthKey: string;
  todayLabel: string;
}

export default function AdminHomePage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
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
        const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

        const [
          { count: teacherCount },
          { count: studentCount },
          { data: classes },
          { count: reportCount },
          { data: alerts },
        ] = await Promise.all([
          supabase.from("teachers").select("id", { count: "exact", head: true }).eq("active", true),
          supabase.from("students").select("id", { count: "exact", head: true }),
          supabase.from("classes").select("*").neq("status", "cancelled").order("start_time"),
          supabase
            .from("progress_reports")
            .select("id", { count: "exact", head: true })
            .gte("created_at", `${monthKey}-01`),
          supabase
            .from("notifications")
            .select("*")
            .eq("user_id", u.id)
            .eq("kind", "missed_class")
            .order("created_at", { ascending: false })
            .limit(5),
        ]);

        const all = (classes ?? []) as ClassSession[];
        const todays = all.filter(
          (c) => tzToday(c.timezone || "Asia/Karachi", now).dow === c.day_of_week,
        );

        const teacherIds = [...new Set(todays.map((c) => c.teacher_id))];
        const studentIds = [...new Set(todays.map((c) => c.student_id))];
        const { data: teacherProfiles } = teacherIds.length
          ? await supabase.from("profiles").select("id, full_name").in("id", teacherIds)
          : { data: [] as Pick<Profile, "id" | "full_name">[] };
        const { data: students } = studentIds.length
          ? await supabase.from("students").select("id, full_name").in("id", studentIds)
          : { data: [] as Pick<Student, "id" | "full_name">[] };
        const teacherName = new Map((teacherProfiles ?? []).map((p) => [p.id, p.full_name]));
        const studentName = new Map((students ?? []).map((s) => [s.id, s.full_name]));

        const classIds = todays.map((c) => c.id);
        const { data: attendance } = classIds.length
          ? await supabase.from("attendance").select("class_id, date").in("class_id", classIds)
          : { data: [] as { class_id: string; date: string }[] };
        const attendedKeys = new Set((attendance ?? []).map((a) => `${a.class_id}|${a.date}`));

        const todayLabel = new Intl.DateTimeFormat("en-GB", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(now);

        if (cancelled) return;
        setData({
          teacherCount: teacherCount ?? 0,
          studentCount: studentCount ?? 0,
          reportCount: reportCount ?? 0,
          todays,
          teacherName,
          studentName,
          attendedKeys,
          alerts: (alerts ?? []) as NotificationItem[],
          now,
          monthKey,
          todayLabel,
        });
      } catch {
        if (!cancelled) setError("Could not load the admin home — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Admin home" subtitle="" />
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      </div>
    );
  }

  if (!user || !data) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  const { todays, now, monthKey, todayLabel } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin home"
        subtitle={`${todayLabel} · ${DAY_NAMES[now.getUTCDay()]} classes below`}
        actions={
          <Link
            href="/live"
            className="rounded-xl bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800"
          >
            Open Live screen →
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Teachers" value={String(data.teacherCount)} sub="Active teachers" />
        <StatCard label="Students" value={String(data.studentCount)} sub="Children enrolled" />
        <StatCard label="Classes today" value={String(todays.length)} sub="Scheduled for today" />
        <StatCard
          label="Reports this month"
          value={String(data.reportCount)}
          sub={`Progress reports created in ${monthKey}`}
        />
      </div>

      <Card>
        <h2 className="mb-3 text-lg font-semibold text-slate-800">Today&apos;s classes</h2>
        {todays.length === 0 ? (
          <EmptyState title="No classes today" body="Add classes from the Classes page." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {todays.map((c) => {
              const { date } = tzToday(c.timezone || "Asia/Karachi", now);
              const start = zonedToUtc(date, c.start_time, c.timezone || "Asia/Karachi");
              const end = new Date(start.getTime() + c.duration_min * 60_000);
              const attended = data.attendedKeys.has(`${c.id}|${date}`);
              const status =
                c.status === "completed" || attended
                  ? "completed"
                  : now >= start && now <= end
                    ? "live"
                    : now > end
                      ? "missed"
                      : "upcoming";
              const tone =
                status === "live" ? "green" : status === "missed" ? "red" : status === "completed" ? "slate" : "blue";
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-800">{c.title}</p>
                    <p className="text-sm text-slate-500">
                      {c.start_time} · {c.duration_min} min · {data.teacherName.get(c.teacher_id) ?? "?"} →{" "}
                      {data.studentName.get(c.student_id) ?? "?"}
                    </p>
                  </div>
                  <Badge tone={tone}>{status}</Badge>
                  {status === "live" ? (
                    <Link
                      href={`/classroom?id=${c.id}&observe=1`}
                      className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Join silently
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">Recent missed-class alerts</h2>
          <Link href="/live" className="text-sm font-semibold text-brand-700 hover:underline">
            View all →
          </Link>
        </div>
        {data.alerts.length === 0 ? (
          <p className="text-sm text-slate-500">No missed-class alerts yet — good news.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.alerts.map((a) => (
              <li key={a.id} className="py-3">
                <p className={`font-semibold ${a.read ? "text-slate-500" : "text-red-700"}`}>
                  {a.read ? "" : "🔴 "}
                  {a.title}
                </p>
                <p className="text-sm text-slate-500">{a.body}</p>
                <p className="mt-1 text-xs text-slate-400">
                  {new Date(a.created_at).toLocaleString("en-GB")}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
