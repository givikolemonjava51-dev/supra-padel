// Waitlist for camps whose registration isn't open yet. An entry is stored first; the visitor sees
// success only after it was saved. Consent to be emailed when registration opens is required;
// marketing consent is separate and optional. No e-mail is sent from here.
//   POST /api/waitlist {name, email, dest, dates, start, pkg, players, message, consent, marketing, ref, website, t, lang}
//        -> {ok:true, id, duplicate?} | {ok:false, error}
// Env: BLOB_READ_WRITE_TOKEN (storage), PROMO_CODES (referral codes are kept only if active).
import { createHash, randomInt } from "node:crypto";
import { configured, readJSON, writeJSON } from "./_lib/store.js";
import { check as checkCode } from "./_lib/promo.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const clean = (v, max = 200) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F<>]/g, "").trim().slice(0, max);
const int = (v, lo, hi, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const EMAIL = /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,24}$/i;
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);
const DEST = new Set(["any", "kac", "tbs", "bat"]), PKG = new Set(["", "weekend", "week", "block"]);

const HITS = new Map();
function limited(ip) {
  const now = Date.now(), a = (HITS.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000); a.push(now); HITS.set(ip, a);
  if (HITS.size > 5000) HITS.clear();
  return a.length > 8;
}

export async function POST(request) {
  let b;
  try { b = await request.json(); } catch (e) { return json({ ok: false, error: "bad_request" }, 400); }
  if (!b || typeof b !== "object") return json({ ok: false, error: "bad_request" }, 400);
  if (clean(b.website) || int(b.t, 0, 1e9) < 2000) return json({ ok: false, error: "rejected" }, 400);
  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "0";
  if (limited(ip)) return json({ ok: false, error: "rate" }, 429);
  if (!configured()) return json({ ok: false, error: "not_configured" }, 503);

  const name = clean(b.name, 120), email = clean(b.email, 254).toLowerCase();
  if (name.length < 2 || !EMAIL.test(email)) return json({ ok: false, error: "invalid", field: name.length < 2 ? "name" : "email" }, 422);
  if (b.consent !== true) return json({ ok: false, error: "invalid", field: "consent" }, 422);
  const dest = DEST.has(b.dest) ? b.dest : "any", pkg = PKG.has(b.pkg) ? b.pkg : "";
  const start = /^\d{4}-\d{2}-\d{2}$/.test(String(b.start || "")) ? b.start : "", dates = clean(b.dates, 80);

  // one entry per email + camp date: a second sign-up returns the first one
  const key = sha([email, dest, start || dates.toLowerCase()].join("|"));
  const prev = await readJSON(`waitlist-locks/${key}.json`).catch(() => null);
  if (prev && prev.id) return json({ ok: true, id: prev.id, duplicate: true });

  const at = new Date().toISOString();
  const rec = { kind: "waitlist", id: "W-" + Date.now().toString(36).toUpperCase() + "-" + randomInt(1e4).toString().padStart(4, "0"), at,
    name, email, dest, pkg, start, dates, players: int(b.players, 1, 10, 1), message: clean(b.message, 1000),
    consentNotify: true, consentMarketing: b.marketing === true, lang: b.lang === "ka" ? "ka" : "en",
    ref: checkCode(b.ref), status: "waiting", notifiedAt: null, ipHash: sha(ip + (process.env.ADMIN_PASSWORD || "")).slice(0, 12) };
  try { await writeJSON(`waitlist/${rec.id}.json`, rec, { create: true }); } catch (e) { return json({ ok: false, error: "store" }, 500); }
  await writeJSON(`waitlist-locks/${key}.json`, { id: rec.id, at }).catch(() => {});
  return json({ ok: true, id: rec.id });
}

export function GET() { return json({ ok: false, error: "POST only" }, 405); }
