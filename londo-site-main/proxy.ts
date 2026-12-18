import { NextResponse, type NextRequest } from "next/server";
import { sameSiteOrigin } from "./lib/http/origin";
import { SESSION_COOKIE } from "./lib/auth/paths";
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method)
      && request.cookies.has(SESSION_COOKIE) && !sameSiteOrigin(request)) {
    return NextResponse.json({ error: "Запрос отклонён." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const headers = new Headers(request.headers);
  headers.set("x-londo-current-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
