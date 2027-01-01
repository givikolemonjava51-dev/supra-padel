// Optional e-mail through Resend (https://resend.com). Nothing is sent unless it is configured:
//   RESEND_API_KEY  - API key (Vercel env only)
//   NOTIFY_EMAIL    - where new requests go (the team's inbox)
//   MAIL_FROM       - sender on a domain verified in Resend, e.g. "SUN · SET <hello@yourdomain.com>".
//                     Guest confirmations are sent only when MAIL_FROM is set, because Resend's test
//                     sender (onboarding@resend.dev) can deliver only to the account owner's own address.
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const canNotify = () => Boolean(process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL);
export const canMailGuest = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM && process.env.GUEST_EMAILS !== "off");

async function send({ to, subject, html, replyTo }) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: "Bearer " + process.env.RESEND_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM || "SUN · SET <onboarding@resend.dev>", to: [to], subject, html, reply_to: replyTo || undefined }),
  });
  if (!r.ok) throw new Error("resend " + r.status);
  return true;
}

const table = (rows) => "<table cellpadding=6 style='border-collapse:collapse;font:14px system-ui'>" +
  rows.map(([k, v]) => `<tr><td style='color:#666'>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join("") + "</table>";

export async function notifyTeam(subject, rows, replyTo) {
  if (!canNotify()) return false;
  try { return await send({ to: process.env.NOTIFY_EMAIL, subject, html: table(rows), replyTo }); } catch (e) { return false; }
}

export async function mailGuest(rec) {
  if (!canMailGuest()) return false;
  const ka = rec.lang === "ka";
  const subject = ka ? `SUN · SET · მოთხოვნა ${rec.ref} მიღებულია` : `SUN · SET · request ${rec.ref} received`;
  const intro = ka
    ? `გამარჯობა ${esc(rec.name)}, შენი მოთხოვნა მიღებულია. ეს ჯერ დადასტურებული ჯავშანი არ არის: 24 საათში გიპასუხებთ თავისუფალი ადგილებით და ზუსტი ფასით.`
    : `Hi ${esc(rec.name)}, we've received your request. It is not a confirmed booking yet: we'll reply within 24 hours with availability and an exact quote.`;
  const rows = [["Reference", rec.ref], ["Camp", rec.pkgLabel], ["Stay", rec.hotelLabel], ["Dates", rec.dates || "—"], ["Players", rec.players],
    ["Estimated total", rec.price ? "$" + rec.price.total.toLocaleString("en-US") : "Quoted separately"]];
  try { return await send({ to: rec.email, subject, html: `<p style='font:15px system-ui'>${intro}</p>` + table(rows), replyTo: process.env.NOTIFY_EMAIL }); } catch (e) { return false; }
}

// "Registration is open" note to a waitlist entry (sent only from the admin page, only to entries that agreed)
export async function mailWaitlistOpen(rec, { link, text } = {}) {
  if (!canMailGuest()) return false;
  const ka = rec.lang === "ka";
  const subject = ka ? "SUN · SET · რეგისტრაცია გაიხსნა" : "SUN · SET · registration is open";
  const body = text ? esc(text) : ka
    ? `გამარჯობა ${esc(rec.name)}, კემპზე, რომლისთვისაც მოლოდინის სიაში ჩაეწერე${rec.dates ? " (" + esc(rec.dates) + ")" : ""}, რეგისტრაცია გაიხსნა.`
    : `Hi ${esc(rec.name)}, registration is now open for the camp you joined the waitlist for${rec.dates ? " (" + esc(rec.dates) + ")" : ""}.`;
  const a = link ? `<p style='font:15px system-ui'><a href="${esc(link)}">${ka ? "დაჯავშნე ადგილი" : "Reserve your place"}</a></p>` : "";
  try { return await send({ to: rec.email, subject, html: `<p style='font:15px system-ui'>${body}</p>` + a, replyTo: process.env.NOTIFY_EMAIL }); } catch (e) { return false; }
}
