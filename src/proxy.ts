import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isLocalMode } from "@/lib/local-mode";
import { backend } from "@/lib/backend";
import { passwordAuthConfigured, readSession, SESSION_COOKIE } from "@/lib/session";

// /api/* routes check auth themselves (cookie session or CLI token) and must
// return JSON, not a login redirect. /x/* is the public sandbox.
const PUBLIC_PATHS = ["/login", "/x", "/api", "/setup"];

export async function proxy(request: NextRequest) {
  const { pathname: path } = request.nextUrl;
  const toSetup = () => {
    if (path === "/setup") return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = "/setup";
    url.search = "";
    return NextResponse.redirect(url);
  };
  // Local mode: embedded database, one local user, no login.
  if (isLocalMode()) {
    if (!process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY) return toSetup();
    if (path === "/login" || path === "/setup") {
      const url = request.nextUrl.clone();
      url.pathname = "/experiments";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }
  // Cloudflare D1: shared-password sign-in with a signed session cookie.
  if (backend() === "d1") {
    if (!passwordAuthConfigured() || (!process.env.GROQ_API_KEY && !process.env.OPENROUTER_API_KEY)) return toSetup();
    const signedIn = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
    const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
    if (!signedIn && !isPublic) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("next", path);
      return NextResponse.redirect(url);
    }
    if (signedIn && (path === "/login" || path === "/setup")) {
      const url = request.nextUrl.clone();
      url.pathname = "/experiments";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }
  // Not configured yet: show the setup checklist instead of crashing.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return toSetup();
  }
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(all) {
          all.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          all.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Verify the session and refresh the cookie if expiring. getClaims() verifies
  // the JWT *locally* against the project's asymmetric signing keys — no network
  // round-trip to the Auth server on every request the way getUser() does (the
  // dominant per-navigation cost). It still reads/refreshes the session cookie,
  // so token refresh is preserved. Requires asymmetric JWT signing keys enabled
  // in Supabase (Dashboard → Authentication → JWT Keys); with a symmetric secret
  // it transparently falls back to a server request.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims ?? null;

  const { pathname } = request.nextUrl;
  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  if (user && pathname === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/experiments";
    url.searchParams.delete("next");
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    // Run on every path except Next internals and static files.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
