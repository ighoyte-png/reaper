import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { sessionNeedsRefresh } from "@/lib/supabase/session-cookie-expiry";

function buildCsp(isDev: boolean): string {
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    "https://va.vercel-scripts.com",
    isDev ? "'unsafe-eval'" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss:",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

function applySecurityHeaders(response: NextResponse, csp: string) {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  if (process.env.NODE_ENV === "production") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains; preload",
    );
  }
}

/**
 * Paths that never need a Supabase session refresh in proxy.
 * Skipping getUser() here is the highest-ROI CPU win: every /api/version poll,
 * avatar, emoji, and PWA icon hit was paying JWT validation + cookie work.
 */
function skipSessionRefresh(pathname: string): boolean {
  if (pathname === "/api/version" || pathname.startsWith("/api/version/")) {
    return true;
  }
  if (pathname.startsWith("/api/avatars/")) return true;
  if (pathname.startsWith("/api/emojis/")) return true;
  if (pathname.startsWith("/pwa-icons/")) return true;
  if (pathname === "/manifest.webmanifest" || pathname === "/manifest") {
    return true;
  }
  // Public share APIs authenticate via token in the route, not cookies.
  if (pathname.startsWith("/api/share/")) return true;
  // Cron / secret-header drains authenticate themselves; skip cookie refresh.
  if (pathname.startsWith("/api/addons/clickup/")) return true;
  if (pathname.startsWith("/api/cron/")) return true;
  if (pathname.startsWith("/api/billing/stripe-webhook")) return true;
  // Platform probe + invite claim authenticate in-route; no proxy getUser.
  if (pathname === "/api/platform/me" || pathname.startsWith("/api/platform/me/")) {
    return true;
  }
  if (pathname.startsWith("/api/accounts/invites/claim")) return true;
  // Push subscribe authenticates in-route; skip cookie refresh on this hot path.
  if (pathname.startsWith("/api/notifications/subscribe")) return true;
  return false;
}

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isDev = process.env.NODE_ENV === "development";
  const csp = buildCsp(isDev);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);

  let response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  applySecurityHeaders(response, csp);

  if (!isSupabaseConfigured() || skipSessionRefresh(pathname)) {
    return response;
  }

  // Only hit Auth when the access token is missing/unreadable or near expiry.
  if (!sessionNeedsRefresh(request)) {
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({
            request: { headers: requestHeaders },
          });
          applySecurityHeaders(response, csp);
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refresh session cookies when the access token is near expiry.
  await supabase.auth.getUser();
  return response;
}

export const config = {
  matcher: [
    /*
     * Run on app/HTML + API, but skip Next internals and common static assets.
     * (PWA icons still match so CSP/security headers apply; session is skipped.)
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|js)$).*)",
  ],
};
