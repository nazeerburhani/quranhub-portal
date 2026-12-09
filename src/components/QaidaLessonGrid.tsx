// Grid of all 77 interactive Noorani Qaida lessons on quranhub.online.
// Every URL was verified live (HTTP 200) on 2026-11-19 before being listed
// here — if a lesson ever stops loading, remove its link, do not guess a
// replacement.
const TOTAL_LESSONS = 77;

export function qaidaLessonUrl(n: number): string {
  return `https://quranhub.online/qaida/lesson-${n}`;
}

export default function QaidaLessonGrid() {
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
      {Array.from({ length: TOTAL_LESSONS }, (_, i) => {
        const n = i + 1;
        return (
          <a
            key={n}
            href={qaidaLessonUrl(n)}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-emerald-100 bg-white px-2 py-2 text-center text-sm font-semibold text-brand-800 shadow-sm hover:bg-emerald-50"
          >
            Lesson {n}
          </a>
        );
      })}
    </div>
  );
}
