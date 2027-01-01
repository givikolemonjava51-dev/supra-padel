// Admin data for reservation requests and partner tracking. Protected twice: middleware.js (Basic Auth on /api/admin/*)
// and the same check here. Never reachable without ADMIN_USER / ADMIN_PASSWORD.
//   GET  /api/admin/reservations            -> {reservations:[...], partners:[...summary], enquiries:[...]}
//   POST /api/admin/reservations {ref, status?, amountPaid?, commissionStatus?, note?}
import { configured, readJSON, writeJSON, listJSON } from "../_lib/store.js";
import { commissionPct } from "../_lib/promo.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const STATUS = ["new", "contacted", "confirmed", "paid", "cancelled"];
const CSTATUS = ["pending", "approved", "paid", "void"];

function authed(request) {
  const pass = process.env.ADMIN_PASSWORD, user = process.env.ADMIN_USER || "supra", h = request.headers.get("authorization") || "";
  if (!pass || !h.startsWith("Basic ")) return false;
  let d = ""; try { d = atob(h.slice(6)); } catch (e) {}
  const i = d.indexOf(":"); return i > -1 && d.slice(0, i) === user && d.slice(i + 1) === pass;
}

// commission: share of the amount actually paid (after the guest's discount), only for confirmed or paid bookings
const commission = (r) => (r.code && ["confirmed", "paid"].includes(r.status) ? Math.round((Number(r.amountPaid) || 0) * commissionPct()) / 100 : 0);

export async function GET(request) {
  if (!authed(request)) return json({ error: "auth" }, 401);
  if (!configured()) return json({ error: "not_configured" }, 503);
  const res = (await listJSON("reservations/")).map((r) => ({ ...r, commission: commission(r) })).sort((a, b) => (a.at < b.at ? 1 : -1));
  const enquiries = (await listJSON("partner-enquiries/")).sort((a, b) => (a.at < b.at ? 1 : -1));
  const by = {};
  for (const r of res) if (r.code) {
    const p = (by[r.code] = by[r.code] || { partner: r.code, code: r.code, reservations: 0, confirmed: 0, amountPaid: 0, discount: 0, commission: 0, commissionPaid: 0 });
    p.reservations++; if (["confirmed", "paid"].includes(r.status)) p.confirmed++;
    p.amountPaid += Number(r.amountPaid) || 0; p.discount += (r.price && r.price.discount) || 0; p.commission += r.commission;
    if (r.commissionStatus === "paid") p.commissionPaid += r.commission;
  }
  return json({ commissionPct: commissionPct(), reservations: res, partners: Object.values(by), enquiries });
}

export async function POST(request) {
  if (!authed(request)) return json({ error: "auth" }, 401);
  if (!configured()) return json({ error: "not_configured" }, 503);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request" }, 400); }
  const ref = String((b && b.ref) || "");
  if (!/^SS-\d{6}-[A-Z0-9]{4}$/.test(ref)) return json({ error: "bad_ref" }, 400);
  const r = await readJSON(`reservations/${ref}.json`);
  if (!r) return json({ error: "not_found" }, 404);
  if (b.status != null) { if (!STATUS.includes(b.status)) return json({ error: "bad_status" }, 400); r.status = b.status; }
  if (b.amountPaid != null) { const n = Number(b.amountPaid); if (!Number.isFinite(n) || n < 0 || n > 1e6) return json({ error: "bad_amount" }, 400); r.amountPaid = Math.round(n * 100) / 100; }
  // marking a commission "paid" is only a record for bookkeeping; no money is moved by this site
  if (b.commissionStatus != null) { if (!r.code || !CSTATUS.includes(b.commissionStatus)) return json({ error: "bad_commission_status" }, 400); r.commissionStatus = b.commissionStatus; }
  if (b.note != null) r.note = String(b.note).slice(0, 2000);
  r.updatedAt = new Date().toISOString();
  await writeJSON(`reservations/${ref}.json`, r);
  return json({ ok: true, reservation: { ...r, commission: commission(r) } });
}
