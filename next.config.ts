import type { NextConfig } from "next";

/**
 * Next.js settings.
 *
 * We deliberately do NOT enable `cacheComponents`. Almost every page in this
 * app shows live data (today's bookings, available slots), so pages are
 * simply rendered fresh on every request. That keeps the code simple and
 * means staff never see out-of-date bookings.
 */
const nextConfig: NextConfig = {
  // Don't advertise which framework we use.
  poweredByHeader: false,

  /** Standard security headers on every page. */
  headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" }, // browsers mustn't guess file types
          { key: "X-Frame-Options", value: "DENY" }, // no one can show our pages inside their site (clickjacking)
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, // don't leak full URLs to other sites
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }, // we never need these
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }, // HTTPS only (live site)
        ],
      },
    ];
  },

  turbopack: {
    // Always treat THIS folder as the project root (a stray package-lock.json
    // higher up, e.g. in C:\Users\<you>, otherwise confuses Next.js).
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
