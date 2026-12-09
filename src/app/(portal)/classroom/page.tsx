// /classroom — classroom shell (client component).
// Loads the class, checks the caller may see it (admin sees all, teacher
// only their own, parent only their own children's), then renders the live
// classroom. ?observe=1 + admin joins silently as an observer.
// Moved from /classroom/[id] — dynamic segments cannot be statically
// exported, so this page reads ?id= instead.
"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { canSeeClassBrowser, getSessionUserBrowser } from "@/lib/session-browser";
import { createClientBrowser } from "@/lib/supabase-browser";
import { getSettings } from "@/lib/settings";
import type { ClassSession, SessionUser, Student } from "@/lib/types";
import type { PortalSettings } from "@/lib/settings-constants";
import ClassroomRoom from "@/components/classroom/ClassroomRoom";

interface Loaded {
  cls: ClassSession;
  student: Student | null;
  teacherName: string;
  studentName: string;
  observe: boolean;
  settings: PortalSettings;
}

function ClassroomInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const classId = searchParams.get("id") ?? "";
  const observeParam = searchParams.get("observe") === "1";
  const [user, setUser] = useState<SessionUser | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const u = await getSessionUserBrowser();
      if (cancelled) return;
      if (!u) {
        router.replace("/login");
        return;
      }
      setUser(u);
      if (!classId) {
        setNotFound(true);
        return;
      }
      try {
        const supabase = createClientBrowser();
        const { data: clsData } = await supabase
          .from("classes")
          .select("*")
          .eq("id", classId)
          .single();
        const cls = (clsData ?? null) as ClassSession | null;
        if (!cls) {
          if (!cancelled) setNotFound(true);
          return;
        }

        const { data: student } = await supabase
          .from("students")
          .select("*")
          .eq("id", cls.student_id)
          .single();
        const { data: teacherProfile } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", cls.teacher_id)
          .single();

        if (!(await canSeeClassBrowser(u, cls, (student as Student | null)?.parent_id ?? undefined))) {
          router.replace("/dashboard");
          return;
        }

        const observe = observeParam && u.role === "admin";

        // Settings are read here (fail-soft to the defaults in
        // lib/settings.ts) and passed down: the annotation default seeds
        // "Student can draw", and the consent note is shown in the room.
        const settings = await getSettings();

        if (cancelled) return;
        setData({
          cls,
          student: (student as Student | null) ?? null,
          teacherName: (teacherProfile as { full_name?: string } | null)?.full_name ?? "Teacher",
          studentName: (student as Student | null)?.full_name ?? "Student",
          observe,
          settings,
        });
      } catch {
        if (!cancelled) setError("Could not load this class — please try again in a moment.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router, classId, observeParam]);

  if (notFound) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-slate-700">Class not found</p>
        <p className="mt-1 text-sm text-slate-500">This class does not exist or was removed.</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="py-16 text-center">
        <p className="text-lg font-semibold text-red-700">Could not load the classroom</p>
        <p className="mt-1 text-sm text-slate-500">{error}</p>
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
    <ClassroomRoom
      cls={{ ...data.cls, student: data.student ?? undefined }}
      user={user}
      teacherName={data.teacherName}
      studentName={data.studentName}
      observe={data.observe}
      annotationDefault={data.settings.student_annotation_default}
      recordingConsentNote={data.settings.recording_consent_note}
    />
  );
}

export default function ClassroomPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <p className="text-sm text-slate-500">Loading…</p>
        </div>
      }
    >
      <ClassroomInner />
    </Suspense>
  );
}
