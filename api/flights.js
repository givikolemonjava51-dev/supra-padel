// Cheapest recently-found fares from the Aviasales Data API (Travelpayouts).
// The API token lives only in the Vercel env var TRAVELPAYOUTS_TOKEN (server-side).
// Optional TRAVELPAYOUTS_MARKER = your Travelpayouts partner id, added to Aviasales links.
//   GET /api/flights?q=lond                     -> city suggestions (no token needed)
//   GET /api/flights?origin=LON&dest=TBS&depart=2027-02-21&return=2027-02-27
// Prices are cached results found by Aviasales users in the last 48 hours, not live.
export const config = { runtime: "edge" };

const API = "https://api.travelpayouts.com/aviasales/v3/prices_for_dates";
const DESTS = new Set(["TBS", "KUT", "BUS"]);
const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const json = (body, maxAge = 0) =>
  new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": maxAge ? `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge}` : "no-store",
    },
  });

const ddmm = (d) => d.slice(8, 10) + d.slice(5, 7);

function withMarker(url) {
  const m = (process.env.TRAVELPAYOUTS_MARKER || "").trim();
  if (!m) return url;
  return url + (url.includes("?") ? "&" : "?") + "marker=" + encodeURIComponent(m);
}

async function suggest(q) {
  const u = new URL("https://autocomplete.travelpayouts.com/places2");
  u.searchParams.set("term", q.slice(0, 60));
  u.searchParams.set("locale", "en");
  u.searchParams.append("types[]", "city");
  u.searchParams.append("types[]", "airport");
  const r = await fetch(u);
  if (!r.ok) return json({ places: [] });
  const seen = new Set();
  const places = (await r.json())
    .filter((p) => p && IATA.test(p.code || ""))
    .map((p) => ({
      code: p.code,
      name: p.type === "airport" ? `${p.name}${p.city_name ? ", " + p.city_name : ""}` : p.name,
      country: p.country_name || "",
    }))
    .filter((p) => !seen.has(p.code) && seen.add(p.code))
    .slice(0, 8);
  return json({ places }, 86400);
}

async function cheapest(params, token, pick = (list) => list[0]) {
  const u = new URL(API);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") u.searchParams.set(k, v);
  u.searchParams.set("currency", "eur");
  u.searchParams.set("sorting", "price");
  u.searchParams.set("limit", params.limit || "1");
  const r = await fetch(u, { headers: { "X-Access-Token": token, "Accept-Encoding": "gzip, deflate" } });
  if (!r.ok) throw new Error("upstream " + r.status);
  const j = await r.json();
  return j && j.success && Array.isArray(j.data) && j.data.length ? pick(j.data) || null : null;
}

export default async function handler(request) {
  const p = new URL(request.url).searchParams;
  const q = (p.get("q") || "").trim();
  if (q) return q.length < 2 ? json({ places: [] }) : suggest(q);

  const origin = (p.get("origin") || "").toUpperCase();
  const dest = (p.get("dest") || "").toUpperCase();
  const depart = p.get("depart") || "";
  const ret = p.get("return") || "";
  if (!IATA.test(origin) || !DESTS.has(dest) || !DAY.test(depart) || (ret && !DAY.test(ret)))
    return new Response(JSON.stringify({ error: "bad request" }), { status: 400, headers: { "content-type": "application/json" } });

  // Plain Aviasales search for these dates: always offered, even with no cached fare.
  const search = withMarker(`https://www.aviasales.com/search/${origin}${ddmm(depart)}${dest}${ret ? ddmm(ret) : ""}1`);
  if (origin === dest) return json({ reason: "same", link: search }, 3600);

  const token = process.env.TRAVELPAYOUTS_TOKEN;
  if (!token) return json({ reason: "setup", link: search }, 60);

  const base = { origin, destination: dest, one_way: ret ? "false" : "true" };
  try {
    let match = "exact";
    let t = await cheapest({ ...base, departure_at: depart, return_at: ret }, token);
    if (!t) {
      // nothing for the exact dates: cheapest seen in the same month(s)
      // Nothing for the exact dates: the cheapest fare from the same month(s) that looks like
      // the same trip (departure within 7 days, similar length), so a 1-day return isn't shown.
      match = "near";
      const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
      const want = ret ? days(depart, ret) : 0;
      const near = (x) => {
        const d = Math.abs(days(depart, (x.departure_at || "").slice(0, 10)));
        if (!(d <= 7)) return false;
        if (!ret) return true;
        const len = days((x.departure_at || "").slice(0, 10), (x.return_at || "").slice(0, 10));
        return len >= Math.max(2, want - 3) && len <= want + 3;
      };
      t = await cheapest(
        { ...base, departure_at: depart.slice(0, 7), return_at: ret ? ret.slice(0, 7) : "", limit: "500" },
        token,
        (list) => list.find(near)
      );
    }
    if (!t) return json({ reason: "none", link: search }, 3600);
    const path = String(t.link || "");
    const link = !path ? search : withMarker("https://www.aviasales.com" + (path.startsWith("/search") ? path : "/search/" + path.replace(/^\//, "")));
    return json(
      {
        price: t.price,
        currency: "EUR",
        airline: t.airline || "",
        transfers: typeof t.transfers === "number" ? Math.max(t.transfers, t.return_transfers || 0) : null,
        departure_at: t.departure_at || "",
        return_at: t.return_at || "",
        match,
        link,
      },
      3600
    );
  } catch (e) {
    return json({ reason: "error", link: search }, 60);
  }
}
