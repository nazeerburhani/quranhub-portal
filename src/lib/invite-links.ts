// Invite links for newly created accounts (G8 fix).
//
// STATIC-EXPORT VERSION: minting a one-time link needs Supabase Auth
// Admin (`generateLink` — service-role key) and emailing it needs the
// Zoho SMTP mailer. Neither exists in a static browser bundle, so
// generateInviteLink / mintAndEmailInvite / sendAccountEmail below are
// stubs that throw a plain error. Account creation, invites and
// password-reset links move to Supabase Edge Functions (see
// lib/edge-functions.ts) — until those are deployed, the admin manages
// accounts in the Supabase dashboard instead.
// appOrigin() is pure and stays.
import type { SupabaseClient } from "@supabase/supabase-js";

/** App origin for the invite link's redirect — NEXT_PUBLIC_APP_URL when
 *  set, else the request's own origin. */
export function appOrigin(req: Request): string {
  const url = new URL(req.url);
  return process.env.NEXT_PUBLIC_APP_URL ?? url.origin;
}

const NOT_AVAILABLE =
  "Invite links are not available in the static build — minting one needs the Supabase Auth Admin API (service-role key), which lives in an Edge Function, not the browser. Manage accounts in the Supabase dashboard until the Edge Functions are deployed (see lib/edge-functions.ts).";

/**
 * NOT AVAILABLE in the static build — see the file header.
 */
export async function generateInviteLink(
  _service: SupabaseClient,
  _email: string,
  _origin: string,
): Promise<string | null> {
  throw new Error(NOT_AVAILABLE);
}

/**
 * NOT AVAILABLE in the static build — see the file header.
 */
export async function mintAndEmailInvite(
  _service: SupabaseClient,
  _email: string,
  _origin: string,
  _personName?: string,
): Promise<{ link: string | null; emailed: boolean; note: string | null }> {
  throw new Error(NOT_AVAILABLE);
}

/**
 * NOT AVAILABLE in the static build — see the file header.
 */
export async function sendAccountEmail(_opts: {
  email: string;
  actionLink: string;
  kind: "invite" | "reset";
  personName?: string;
}): Promise<{ emailed: boolean; reason?: string }> {
  throw new Error(NOT_AVAILABLE);
}
