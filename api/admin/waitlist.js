// Admin data for the waitlist (Basic Auth: middleware.js on /api/admin/* and the same check here).
//   GET  /api/admin/waitlist?dest=kac|tbs|bat|any&start=YYYY-MM-DD&status=waiting|notified|removed
//   POST /api/admin/waitlist {action:"status", id, status}
//   POST /api/admin/waitlist {action:"notify", ids:[...], link?, dryRun?}
//        e-mails "registration is open" to the chosen entries that agreed to it and weren't notified yet.
//        Sends only when RESEND_API_KEY + MAIL_FROM are set; otherwise reports how many would get it.
import { configured, readJSON, writeJSON, listJSON } from "../_lib/store.js";
import { canMailGuest, mailWaitlistOpen } from "../_lib/mail.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const STATUS = ["waiting", "notified", "removed"];
const ID = /^W-[A-Z0-9]+-\d{4}$/;

function authed(request) {
  const pass = process.env.ADMIN_PASSWORD, user = process.env.ADMIN_USER || "supra", h = request.headers.get("authorization") || "";
  if (!pass || !h.startsWith("Basic ")) return false;
  let d = ""; try { d = atob(h.slice(6)); } catch (e) {}
  const i = d.indexOf(":"); return i > -1 && d.slice(0, i) === user && d.slice(i + 1) === pass;
}

export async function GET(request) {
  if (!authed(request)) return json({ error: "auth" }, 401);
  if (!configured()) return json({ error: "not_configured" }, 503);
  const q = new URL(request.url).searchParams, dest = q.get("dest"), start = q.get("start"), status = q.get("status");
  let all = (await listJSON("waitlist/", 2000)).sort((a, b) => (a.at < b.at ? 1 : -1));
  const camps = {};
  for (const w of all) { const k = (w.dest || "any") + "|" + (w.start || w.dates || ""); const c = (camps[k] = camps[k] || { dest: w.dest, start: w.start, dates: w.dates, entries: 0, players: 0, waiting: 0 }); c.entries++; c.players += w.players || 1; if (w.status === "waiting") c.waiting++; }
  if (dest) all = all.filter((w) => w.dest === dest);
  if (start) all = all.filter((w) => w.start === start);
  if (status) all = all.filter((w) => w.status === status);
  return json({ entries: all, camps: Object.values(camps), canEmail: canMailGuest() });
}

export async function POST(request) {
  if (!authed(request)) return json({ error: "auth" }, 401);
  if (!configured()) return json({ error: "not_configured" }, 503);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "bad_request" }, 400); }
  if (b.action === "status") {
    if (!ID.test(String(b.id || "")) || !STATUS.includes(b.status)) return json({ error: "bad_request" }, 400);
    const r = await readJSON(`waitlist/${b.id}.json`); if (!r) return json({ error: "not_found" }, 404);
    r.status = b.status; r.updatedAt = new Date().toISOString(); await writeJSON(`waitlist/${b.id}.json`, r);
    return json({ ok: true, entry: r });
  }
  if (b.action === "notify") {
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x) => ID.test(String(x))).slice(0, 500);
    const link = /^https:\/\/[\w.-]+(\/[\w\-./?=&%#]*)?$/.test(String(b.link || "")) ? b.link : "";
    const list = [];
    for (const id of ids) { const r = await readJSON(`waitlist/${id}.json`); if (r && r.consentNotify && r.status === "waiting") list.push(r); }
    if (b.dryRun || !canMailGuest()) return json({ ok: true, sent: 0, eligible: list.length, canEmail: canMailGuest() });
    let sent = 0;
    for (const r of list) { if (await mailWaitlistOpen(r, { link })) { r.status = "notified"; r.notifiedAt = new Date().toISOString(); await writeJSON(`waitlist/${r.id}.json`, r); sent++; } }
    return json({ ok: true, sent, eligible: list.length, canEmail: true });
  }
  return json({ error: "bad_request" }, 400);
}
