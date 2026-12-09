// Google Meet fallback (owner order 20 Nov 06:44–06:45: "connect the
// Google Meet API or find another free one, and add our features into
// it" + "unlimited calling minutes free API").
//
// Google Meet free is genuinely unlimited for 1-to-1 calls (up to 24
// hours per meeting, unlimited meetings, no card) — but Meet is a CLOSED
// product and that has to be said plainly:
// - Meet CANNOT be embedded in an iframe (it sends X-Frame-Options), so
//   the classroom NEVER renders Meet inside the portal page.
// - Meet's own UI cannot be extended — no portal whiteboard, annotation,
//   polls or notes inside Meet's screen.
// What the portal DOES: at booking time it creates a Google Calendar
// event with a Meet link (events.insert + conferenceData) and stores the
// link on the class. In the classroom the teacher and the parent open
// the Meet link in a new tab for video, while the portal's own features
// — Lesson, Whiteboard, Notes, Chat, Polls, attendance, hand raise —
// keep running on the classroom page itself. The video lives in Meet;
// everything the portal adds lives in the portal, around the Meet window.
//
// Auth: a Google Cloud OAuth client (desktop/web app) with the Calendar
// scope, authorised ONCE by the admin; the refresh token lives in the
// environment (GOOGLE_CALENDAR_REFRESH_TOKEN) and this lib mints a fresh
// access token from it for every call. No googleapis package — plain
// fetch against the Google REST endpoints, so there is no new dependency.
// The redirect URI the Google Cloud console must allow is exported below
// (MEET_REDIRECT_URI) and served by /api/auth/google/callback, which
// exchanges the authorisation code and shows the refresh token to the
// admin. The Google Cloud setup itself is a separate browser step — this
// adapter fails clearly (not silently) while the credentials are absent.
// STATIC-EXPORT VERSION: creating a Meet link needs the Google Calendar
// OAuth client secret + refresh token (GOOGLE_CALENDAR_CLIENT_SECRET /
// GOOGLE_CALENDAR_REFRESH_TOKEN). Those are server secrets and can never
// live in a browser bundle, so link creation is NOT available in the
// static build: createMeetEvent / createMeetLinkForClass /
// ensureMeetLinkForClass / deleteMeetEvent / meetAuthUrl throw a plain
// error, and isMeetConfigured() returns false. A class booked as Meet
// still works when it already has a stored meet_link (the classroom
// uses the stored link); only creating a NEW link is unavailable until
// an Edge Function takes it over. The pure helpers below
// (nextClassOccurrence, tzOffsetMs, zonedTimeToUtc) are browser-safe
// and unchanged.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClassSession } from "./types";

/**
 * The OAuth redirect URI the portal uses. It must be registered EXACTLY
 * in the Google Cloud console (APIs & Services → Credentials → the OAuth
 * client → Authorised redirect URIs) or Google refuses the authorisation.
 * NEXT_PUBLIC_APP_URL may override the host in non-production deploys.
 */
export const MEET_REDIRECT_URI = `${(
  process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.quranhub.online"
).replace(/\/$/, "")}/api/auth/google/callback`;

/** The Google OAuth scope this adapter needs (create calendar events). */
export const MEET_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

/** The static build has no server credentials — Meet is never "connected". */
export function isMeetConfigured(): boolean {
  return false;
}

/**
 * NOT AVAILABLE in the static build: the authorisation URL needs the
 * Google OAuth client id, a server-side value.
 */
export function meetAuthUrl(): string {
  throw new Error(
    "Google Meet is not connected in the static build — connecting Google Calendar needs a server step (see lib/meet.ts).",
  );
}

export interface MeetEventResult {
  /** https://meet.google.com/xxx-xxxx-xxx — the link the class joins on. */
  link: string;
  /** Google Calendar event id (for cancelling the event later). */
  eventId: string;
  /** The event's own page (rarely needed — kept for debugging). */
  htmlLink?: string;
}

/**
 * NOT AVAILABLE in the static build: creating a Google Calendar event
 * needs the Google OAuth client secret + refresh token (server secrets).
 * Kept as a stub so callers fail with a plain message instead of a
 * confusing network error.
 */
export async function createMeetEvent(_opts: {
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  timeZone: string;
}): Promise<MeetEventResult> {
  throw new Error(
    "Google Meet is not connected in the static build — creating Meet links needs a server step (see lib/meet.ts).",
  );
}

// --- timezone helpers (no date library in the portal) -----------------

/** Offset (ms) of a timezone at one instant, via Intl. */
function tzOffsetMs(timeZone: string, date: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUTC = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return asUTC - date.getTime();
}

/** A wall-clock date+time in a timezone, as a UTC instant. */
function zonedTimeToUtc(dateStr: string, timeStr: string, timeZone: string): Date {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const [h, mi] = timeStr.split(":").map(Number);
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi));
  const off1 = tzOffsetMs(timeZone, guess);
  const corrected = new Date(guess.getTime() - off1);
  const off2 = tzOffsetMs(timeZone, corrected);
  return new Date(corrected.getTime() - (off2 - off1));
}

/**
 * The class's next concrete occurrence (start + end instants). One-off
 * classes use their class_date; recurring classes use the next date
 * whose weekday matches day_of_week and whose start time is still ahead.
 */
export function nextClassOccurrence(cls: {
  day_of_week: number;
  start_time: string;
  duration_min: number;
  timezone: string;
  recurring?: boolean;
  class_date?: string | null;
}): { start: Date; end: Date } {
  const tz = cls.timezone || "Asia/Karachi";
  if (cls.recurring === false && cls.class_date) {
    const start = zonedTimeToUtc(cls.class_date, cls.start_time, tz);
    return { start, end: new Date(start.getTime() + cls.duration_min * 60000) };
  }
  const now = new Date();
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [ty, tm, td] = dtf
    .format(now)
    .split("-")
    .map(Number);
  const dayMs = 24 * 60 * 60 * 1000;
  for (let add = 0; add < 8; add++) {
    const base = Date.UTC(ty, tm - 1, td) + add * dayMs;
    const d = new Date(base);
    if (d.getUTCDay() !== cls.day_of_week) continue;
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
      d.getUTCDate(),
    ).padStart(2, "0")}`;
    const start = zonedTimeToUtc(dateStr, cls.start_time, tz);
    if (start.getTime() <= now.getTime()) continue;
    return { start, end: new Date(start.getTime() + cls.duration_min * 60000) };
  }
  // Unreachable in practice (a weekday always recurs within 7 days).
  throw new Error("Could not find the class's next occurrence");
}

/** NOT AVAILABLE in the static build — see createMeetEvent. */
export async function createMeetLinkForClass(_cls: {
  title: string;
  day_of_week: number;
  start_time: string;
  duration_min: number;
  timezone: string;
  recurring?: boolean;
  class_date?: string | null;
}): Promise<MeetEventResult> {
  throw new Error(
    "Google Meet is not connected in the static build — creating Meet links needs a server step (see lib/meet.ts).",
  );
}

/** NOT AVAILABLE in the static build — see createMeetEvent. */
export async function deleteMeetEvent(_eventId: string): Promise<void> {
  throw new Error(
    "Google Meet is not connected in the static build — deleting Calendar events needs a server step (see lib/meet.ts).",
  );
}

/**
 * Ensure a Meet class has its link. STATIC BUILD: only a STORED link
 * is returned — creating a new link is not available (see
 * createMeetEvent). Throws a plain error when the class has no stored
 * link.
 */
export async function ensureMeetLinkForClass(
  _supabase: SupabaseClient,
  cls: ClassSession,
): Promise<{ link: string; eventId: string }> {
  if (cls.meet_link) {
    return { link: cls.meet_link, eventId: cls.meet_event_id ?? "" };
  }
  throw new Error(
    "Google Meet is not connected yet — this class has no stored Meet link and creating one needs a server step (see lib/meet.ts).",
  );
}
