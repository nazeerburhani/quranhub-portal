// Shared temporary-password generator for admin/teacher-created accounts.
// 12 random bytes, base64url — 16 characters, no confusing look-alikes
// handling needed (shown once on screen, then gone).
// STATIC-EXPORT VERSION: WebCrypto (crypto.getRandomValues) instead of
// node:crypto — browser-safe.
export function randomPassword(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
