import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  // Standalone output is for the Docker runner and desktop local server, which have no pnpm/next CLI.
  output: process.env.DOCKER_BUILD === "1" ? "standalone" : undefined,
  agentRules: false,
  experimental: { agentUpgrade: false },
  allowedDevOrigins: ['192.168.99.203'],
  // Next's dev request logger prints the full query, including the authorization code and state.
  logging: { incomingRequests: { ignore: [/^\/api\/mcp-servers\/oauth\/callback\/?(?:\?|$)/] } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // Next.js skips single-value Route Handler headers already set by config.
        // Exclude /api from this CSP so the OAuth callback can set its nonce CSP.
        source: "/((?!api/).*)",
        headers: [
          // frame-src keeps the HTML preview from navigating anywhere: its srcdoc is exempt, whatever it
          // opens is not. Without it, a preview in the desktop app opens the system browser unasked.
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'",
          },
        ],
      },
    ];
  },
  // Redirect /settings before RSC rendering so direct visits skip SettingsIndexPage's
  // thrown NEXT_REDIRECT (which trips React Flight dev performance.measure under clock skew).
  async redirects() {
    return [
      {
        source: "/settings",
        destination: "/settings/general",
        permanent: false,
      },
    ];
  },
};

// No-arg form auto-discovers ./src/i18n/request.ts.
// Never pass an absolute path here — Turbopack rejects it.
const withNextIntl = createNextIntlPlugin();

export default withNextIntl(nextConfig);
