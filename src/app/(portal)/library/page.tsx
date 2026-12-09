"use client";

// Library — the academy's book shelf, for every role.
// REAL content only, and only URLs verified live (HTTP 200) on 2026-11-19:
// the 77 interactive Noorani Qaida lessons, plus 10 quranhub.online guides.
// Nothing here is invented: guide titles below are the URL slugs turned
// into readable titles (mechanical, not editorial), and no book title or
// author is claimed anywhere.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getSessionUserBrowser } from "@/lib/session-browser";
import { Card, PageHeader } from "@/components/ui";
import QaidaLessonGrid from "@/components/QaidaLessonGrid";

// Slugs of guides verified live (HTTP 200) on 2026-11-19. The title shown
// is the slug in title case — derived from the URL, not invented.
const GUIDE_SLUGS = [
  "how-much-do-online-quran-classes-cost",
  "online-quran-classes-vs-local-masjid-classes",
  "how-long-does-it-take-to-memorize-the-quran",
  "how-long-does-it-take-to-learn-noorani-qaida",
  "tajweed-for-beginners",
  "female-quran-teacher-for-kids",
  "how-to-choose-online-quran-academy",
  "how-many-days-a-week-quran-classes",
  "one-to-one-vs-group-quran-classes",
  "affordable-online-quran-classes-for-kids",
];

function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export default function LibraryPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSessionUserBrowser()
      .then((user) => {
        if (cancelled) return;
        if (!user) router.replace("/login");
        else setReady(true);
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!ready) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Library"
        subtitle="Books and lessons from QuranHub — everything here opens on quranhub.online."
      />

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Noorani Qaida — 77 lessons</h2>
        <p className="mb-3 text-sm text-slate-500">
          Interactive lessons with audio — the same lessons used inside the classroom.
        </p>
        <QaidaLessonGrid />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Guides from quranhub.online</h2>
        <p className="mb-3 text-sm text-slate-500">
          Reading for parents and students — costs, memorisation, Tajweed, choosing a teacher.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          {GUIDE_SLUGS.map((slug) => (
            <Card key={slug}>
              <a
                href={`https://quranhub.online/guides/${slug}`}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-brand-800 hover:underline"
              >
                {titleFromSlug(slug)}
              </a>
              <p className="mt-1 break-all text-xs text-slate-400">
                quranhub.online/guides/{slug}
              </p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
