/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export for GitHub Pages (Option A migration, session 1).
  // There is no server on Pages: no API routes, no middleware, no headers().
  output: "export",
  transpilePackages: ["@tldraw/tldraw"],
  images: {
    remotePatterns: [],
    unoptimized: true,
  },
  // NOTE: the old headers() block (Permissions-Policy for classroom
  // camera/mic/display-capture) is not supported under output: "export"
  // and was removed. Camera/mic/display-capture work by default on HTTPS
  // same-origin; the header was permissive anyway. Verify on the live URL.
};

export default nextConfig;
