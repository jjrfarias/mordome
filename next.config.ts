import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const contentSecurityPolicy = [
  "default-src 'self'",
  isDev ? "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://www.gstatic.com" : "script-src 'self' 'unsafe-inline' https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://cdnjs.cloudflare.com https://cdninstagram.com https://*.cdninstagram.com https://fbcdn.net https://*.fbcdn.net https://instagram.com https://*.instagram.com",
  "media-src 'self' blob: https://cdninstagram.com https://*.cdninstagram.com https://fbcdn.net https://*.fbcdn.net https://instagram.com https://*.instagram.com",
  isDev ? "connect-src 'self' http://127.0.0.1:19327 ws: https://router.project-osrm.org https://viacep.com.br" : "connect-src 'self' http://127.0.0.1:19327 https://router.project-osrm.org https://viacep.com.br",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(isDev ? { allowedDevOrigins: ["192.168.1.5"] } : {}),
  async headers() {
    return [
      // General defaults below are overridden for OAuth responses by the final rule.
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
        ],
      },
      {
        source: "/api/integrations/instagram/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};
export default nextConfig;
