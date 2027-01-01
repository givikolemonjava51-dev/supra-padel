// Checks a promo code for the booking configurator.
// The codes live only in the Vercel env var PROMO_CODES (server-side), never in the page or this repo:
//   PROMO_CODES="CODE1,CODE2,CODE3"        -> each gives PROMO_PCT percent (default 10)
//   POST /api/promo {"code":"..."}  ->  {"valid":true,"code":"CODE1","pct":10} or {"valid":false}
export const config = { runtime: "edge" };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export default async function handler(request) {
  if (request.method !== "POST") return json({ valid: false, error: "POST only" }, 405);
  let code = "";
  try {
    const b = await request.json();
    code = String((b && b.code) || "").trim().toUpperCase();
  } catch (e) {}
  if (!/^[A-Z0-9]{3,24}$/.test(code)) return json({ valid: false });
  const codes = new Set(
    String(process.env.PROMO_CODES || "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
  );
  const pct = Math.min(50, Math.max(1, parseInt(process.env.PROMO_PCT || "10", 10) || 10));
  return codes.has(code) ? json({ valid: true, code, pct }) : json({ valid: false });
}
