/**
 * Proxy (called "middleware" before Next.js 16) runs before every matching request.
 *
 * This is only a QUICK first check: no session cookie -> go to /login.
 * The real check (is the cookie valid? which business?) happens in
 * requireAdmin() on every page and action, because the proxy can't
 * safely be the only line of defence.
 */
import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  if (!request.cookies.has("session")) {
    const url = new URL("/login", request.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
