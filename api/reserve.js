// Receives reservation requests (and partner enquiries) from the website.
// A request is stored first; the guest sees success only after it was saved.
// It is a REQUEST, not a confirmed booking, and no payment is taken.
//   POST /api/reserve  {kind?:"partner", ...fields}  ->  {ok:true, ref, guestEmail} | {ok:false, error}
// Env: BLOB_READ_WRITE_TOKEN (storage), PROMO_CODES / PROMO_PCT (discount codes),
//      optional RESEND_API_KEY + NOTIFY_EMAIL (+ MAIL_FROM for guest e-mails).
import { createHash, randomInt } from "node:crypto";
import PRICING from "./_lib/pricing.js";
import { configured, readJSON, writeJSON } from "./_lib/store.js";
import { check as checkCode, pct as promoPct } from "./_lib/promo.js";
import { notifyTeam, mailGuest } from "./_lib/mail.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const clean = (v, max = 200) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F<>]/g, "").trim().slice(0, max);
const int = (v, lo, hi, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,24}$/i;
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);

// best-effort rate limit per server instance (the duplicate lock below is the durable guard)
const HITS = new Map();
function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 6;
  const a = (HITS.get(ip) || []).filter((t) => now - t < win); a.push(now); HITS.set(ip, a);
  if (HITS.size > 5000) HITS.clear();
  return a.length > max;
}

function refCode() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0"), A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = ""; for (let i = 0; i < 4; i++) s += A[randomInt(A.length)];
  return `SS-${String(d.getUTCFullYear()).slice(2)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${s}`;
}

// the price is always recalculated here from the same table the site uses; the browser's figure is only compared
export function quote({ pkg, group, room, players, extraNights, code }) {
  const q = PRICING.pkgs[pkg];
  if (!q || q.price == null) return null;
  const night = room === "own" ? 0 : PRICING.rooms[room].night;
  const perPerson = q.price + night * q.nights + night * extraNights;
  const pctOff = code ? promoPct() : 0;
  const perPersonPaid = Math.round((perPerson * (100 - pctOff)) / 100);
  return { program: q.price, nightly: night, nights: q.nights, extraNights, perPerson, pctOff, perPersonPaid,
           subtotal: perPerson * players, discount: (perPerson - perPersonPaid) * players, total: perPersonPaid * players, currency: PRICING.currency };
}

export async function POST(request) {
  let b;
  try { b = await request.json(); } catch (e) { return json({ ok: false, error: "bad_request" }, 400); }
  if (!b || typeof b !== "object") return json({ ok: false, error: "bad_request" }, 400);
  // spam: hidden field filled in or form sent faster than a person can fill it -> pretend nothing happened, store nothing
  if (clean(b.website) || (b.kind !== "partner" && int(b.t, 0, 1e9) < 3000)) return json({ ok: false, error: "rejected" }, 400);
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "0";
  if (limited(ip)) return json({ ok: false, error: "rate" }, 429);
  if (!configured()) return json({ ok: false, error: "not_configured" }, 503);

  const name = clean(b.name, 120), email = clean(b.email, 254).toLowerCase(), lang = b.lang === "ka" ? "ka" : "en";
  if (name.length < 2 || !EMAIL.test(email)) return json({ ok: false, error: "invalid", field: name.length < 2 ? "name" : "email" }, 422);
  const ipHash = sha(ip + (process.env.ADMIN_PASSWORD || "")).slice(0, 12), at = new Date().toISOString();

  if (b.kind === "partner") {
    const rec = { kind: "partner", id: "P-" + Date.now().toString(36).toUpperCase() + randomInt(1e4), at, name, email, link: clean(b.link, 300), message: clean(b.message, 3000), lang, status: "new", ipHash };
    try { await writeJSON(`partner-enquiries/${rec.id}.json`, rec, { create: true }); } catch (e) { return json({ ok: false, error: "store" }, 500); }
    await notifyTeam(`SUN · SET partner enquiry · ${name}`, [["Name", name], ["Email", email], ["Channel / club", rec.link], ["Message", rec.message]], email);
    return json({ ok: true, ref: rec.id, guestEmail: false });
  }

  const pkg = PRICING.pkgs[b.pkg] ? b.pkg : null;
  const group = PRICING.groups[b.hotelGroup] ? b.hotelGroup : null;
  if (!pkg || !group) return json({ ok: false, error: "invalid", field: "camp" }, 422);
  if (!PRICING.groups[group].open) return json({ ok: false, error: "closed" }, 422); // Batumi: registration not open
  const room = b.room === "own" || (PRICING.rooms[b.room] && PRICING.rooms[b.room].group === group) ? b.room : null;
  if (!room) return json({ ok: false, error: "invalid", field: "room" }, 422);
  const players = int(b.players, 1, 10, 0);
  if (!players) return json({ ok: false, error: "invalid", field: "players" }, 422);
  const xb = int(b.xb, 0, 14), xa = int(b.xa, 0, 14), dates = clean(b.dates, 80);

  // one discount only: a typed promo code wins over a referral link; both must be active codes
  const promo = checkCode(b.promo), ref = checkCode(b.ref);
  const code = promo || ref || null;
  const price = quote({ pkg, group, room, players, extraNights: xb + xa, code });
  const shown = parseInt(String(b.shownTotal || "").replace(/[^\d]/g, ""), 10) || null;

  // duplicate protection: same idempotency key, or the same guest/camp/dates within a day
  const idem = clean(b.idem, 80);
  const dupKey = sha([email, pkg, group, dates.toLowerCase(), new Date().toISOString().slice(0, 10)].join("|"));
  for (const k of [idem && "idem-" + sha(idem), "dup-" + dupKey].filter(Boolean)) {
    const prev = await readJSON(`locks/${k}.json`).catch(() => null);
    if (prev && prev.ref) return json({ ok: true, ref: prev.ref, duplicate: true, guestEmail: false });
  }

  const rec = {
    kind: "reservation", ref: "", at, status: "new", lang,
    name, email, phone: [clean(b.phoneCc, 6).replace(/[^+\d]/g, ""), clean(b.phone, 40)].filter(Boolean).join(" "), message: clean(b.message, 3000),
    companionInquiry: b.companion === true,
    pkg, pkgLabel: PRICING.pkgs[pkg].label, group, hotelLabel: PRICING.groups[group].label, room, roomLabel: room === "own" ? "Own accommodation" : PRICING.rooms[room].label,
    dates, players, extraNightsBefore: xb, extraNightsAfter: xa,
    code, codeSource: promo ? "promo" : ref ? "referral" : null, rejectedCodes: [clean(b.promo, 30), clean(b.ref, 30)].filter((c) => c && c.toUpperCase() !== code),
    price, shownTotal: shown, priceMismatch: Boolean(price && shown && shown !== price.total),
    amountPaid: 0, commissionStatus: code ? "pending" : null, ipHash,
  };
  let saved = false;
  for (let i = 0; i < 5 && !saved; i++) {
    rec.ref = refCode();
    try { await writeJSON(`reservations/${rec.ref}.json`, rec, { create: true }); saved = true; }
    catch (e) { if (!/exist/i.test(String(e && e.message))) return json({ ok: false, error: "store" }, 500); }
  }
  if (!saved) return json({ ok: false, error: "store" }, 500);
  for (const k of [idem && "idem-" + sha(idem), "dup-" + dupKey].filter(Boolean)) await writeJSON(`locks/${k}.json`, { ref: rec.ref, at }).catch(() => {});

  const money = (n) => "$" + Number(n).toLocaleString("en-US");
  await notifyTeam(`SUN · SET request ${rec.ref} · ${name}`, [["Reference", rec.ref], ["Name", name], ["Email", email], ["Phone", rec.phone || "—"], ["Camp", rec.pkgLabel],
    ["Stay", rec.hotelLabel + " · " + rec.roomLabel], ["Dates", dates || "—"], ["Players", players], ["Extra nights", xb + " before / " + xa + " after"], ["Non-playing companion", rec.companionInquiry ? "asked for options" : "—"],
    ["Code", code ? code + " (" + rec.codeSource + ")" : "—"], ["Estimated total", price ? money(price.total) : "Quoted separately"], ["Message", rec.message || "—"]], email);
  const guestEmail = await mailGuest(rec);
  // what was actually stored, so the success screen shows only saved information
  const summary = { ref: rec.ref, pkg, pkgLabel: rec.pkgLabel, group, hotelLabel: rec.hotelLabel, roomLabel: rec.roomLabel, dates, players,
    extraNightsBefore: xb, extraNightsAfter: xa, code, companionInquiry: rec.companionInquiry, price };
  return json({ ok: true, ref: rec.ref, guestEmail, summary });
}

export function GET() { return json({ ok: false, error: "POST only" }, 405); }
