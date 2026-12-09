"use client";

// Parent Requests page (P1 #13) — loads the parent's children, their
// classes, and the parent's own change requests.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import ChangeRequestForm from "@/components/ChangeRequestForm";
import type { ChangeRequest, ClassSession, SessionUser } from "@/lib/types";

interface Loaded {
  children: { id: string; full_name: string }[];
  classes: { id: string; title: string; student_id: string }[];
  requests: ChangeRequest[];
}

export default function ParentChangeRequestsPage() {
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
      if (u.role !== "parent") {
        router.replace("/dashboard");
        return;
      }
      setUser(u);
      const children = u.children ?? [];
      try {
        const supabase = createClientBrowser();
        const childIds = children.map((c) => c.id);
        let classes: ClassSession[] = [];
        if (childIds.length > 0) {
          const { data } = await supabase
            .from("classes")
            .select("*")
            .in("student_id", childIds)
            .neq("status", "cancelled")
            .order("day_of_week")
            .order("start_time");
          classes = (data ?? []) as ClassSession[];
        }
        const { data: reqRows } = await supabase
          .from("change_requests")
          .select("*")
          .eq("parent_id", u.id)
          .order("created_at", { ascending: false })
          .limit(50);
        const requests = (reqRows ?? []) as ChangeRequest[];
        if (cancelled) return;
        setData({
          children: children.map((c) => ({ id: c.id, full_name: c.full_name })),
          classes: classes.map((c) => ({ id: c.id, title: c.title, student_id: c.student_id })),
          requests,
        });
      } catch {
        if (!cancelled) setError("Could not load your requests — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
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

  return (
    <ChangeRequestForm
      children={data.children}
      classes={data.classes}
      requests={data.requests}
    />
  );
}
