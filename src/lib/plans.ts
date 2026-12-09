// The plans the live site sells (P1 #12 — the portal's plan list was
// stale: it offered "family", which the site does not sell, and missed
// daily / family-plus / quran-math / quran-2-subjects).
// Prices are the live site prices (lib/site.ts on quranhub.online) —
// shown here only as labels so the admin/teacher picks the right plan;
// the portal never charges.
export const PLAN_OPTIONS = [
  { value: "starter", label: "Starter — $32/mo" },
  { value: "regular", label: "Regular — $44/mo" },
  { value: "intensive", label: "Intensive — $69/mo" },
  { value: "daily", label: "Daily — $94/mo" },
  { value: "family-plus", label: "Family Plus — $186/mo" },
  { value: "quran-math", label: "Quran + Maths — $125/mo" },
  { value: "quran-2-subjects", label: "Quran + 2 Subjects — $150/mo" },
] as const;

export const PLAN_VALUES = PLAN_OPTIONS.map((p) => p.value);

/** Display label for a stored plan value ("regular" → "Regular — $44/mo"). */
export function PLAN_LABEL(value: string | null | undefined): string {
  if (!value) return "No plan";
  const found = PLAN_OPTIONS.find((p) => p.value === value);
  return found ? found.label : value;
}
