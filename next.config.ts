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
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
