// Display exchange rates for the currency switcher. USD stays the source of truth for every price:
// these rates are only used to show an indicative converted figure, and the site falls back to USD
// whenever a rate is missing. Sources: European Central Bank via Frankfurter (EUR, GBP) and the
// National Bank of Georgia (GEL, official daily rate). Nothing is ever estimated or hard-coded.
//   GET /api/rates -> {base:"USD", rates:{EUR, GBP, GEL}, date, sources}
export const config = { runtime: "edge" };

const json = (body, status = 200, cache = "public, s-maxage=21600, stale-while-revalidate=43200") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache } });

async function getJSON(url, ms = 6000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal, headers: { accept: "application/json" } }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); }
  finally { clearTimeout(t); }
}

export default async function handler() {
  const rates = {}, sources = [], dates = [];
  const [ecb, nbg] = await Promise.allSettled([
    getJSON("https://api.frankfurter.app/latest?from=USD&to=EUR,GBP"),
    getJSON("https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/?currencies=USD"),
  ]);
  if (ecb.status === "fulfilled" && ecb.value && ecb.value.rates) {
    for (const c of ["EUR", "GBP"]) { const v = Number(ecb.value.rates[c]); if (v > 0 && v < 10) rates[c] = v; }
    if (rates.EUR || rates.GBP) { sources.push("ECB (frankfurter.app)"); dates.push(ecb.value.date); }
  }
  if (nbg.status === "fulfilled" && Array.isArray(nbg.value) && nbg.value[0]) {
    const u = (nbg.value[0].currencies || []).find((x) => x.code === "USD");
    const v = u && Number(u.rate) / (Number(u.quantity) || 1);
    if (v > 0.5 && v < 20) { rates.GEL = v; sources.push("National Bank of Georgia"); dates.push(String(u.date || nbg.value[0].date || "").slice(0, 10)); }
  }
  if (!Object.keys(rates).length) return json({ base: "USD", rates: {}, error: "unavailable" }, 503, "no-store");
  return json({ base: "USD", rates, date: dates.filter(Boolean).sort()[0] || null, sources });
}
