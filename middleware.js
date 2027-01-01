// Password-protects the internal pricing page (/admin) with HTTP Basic Auth.
// Login and password come from the Vercel env vars ADMIN_USER and ADMIN_PASSWORD.
export const config = { matcher: ["/admin", "/admin.html", "/admin/:path*", "/api/admin/:path*"] };

export default function middleware(request) {
  const user = process.env.ADMIN_USER || "supra";
  const pass = process.env.ADMIN_PASSWORD;
  const header = request.headers.get("authorization") || "";
  if (pass && header.startsWith("Basic ")) {
    let decoded = "";
    try { decoded = atob(header.slice(6)); } catch (e) {}
    const i = decoded.indexOf(":");
    if (i > -1 && decoded.slice(0, i) === user && decoded.slice(i + 1) === pass) return; // allowed: continue to the page
  }
  return new Response("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Supra Padel admin", charset="UTF-8"', "Cache-Control": "no-store" },
  });
}
