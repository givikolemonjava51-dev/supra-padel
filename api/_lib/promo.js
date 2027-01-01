// Promo / partner codes: only from env PROMO_CODES (comma separated), PROMO_PCT percent each.
export function codes() {
  return new Set(String(process.env.PROMO_CODES || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
}
export const pct = () => Math.min(50, Math.max(1, parseInt(process.env.PROMO_PCT || "10", 10) || 10));
export function check(code) {
  code = String(code || "").trim().toUpperCase();
  return /^[A-Z0-9]{3,24}$/.test(code) && codes().has(code) ? code : null;
}
// Share of the amount actually paid that goes to the partner (default 10%)
export const commissionPct = () => Math.min(50, Math.max(0, parseFloat(process.env.PARTNER_COMMISSION_PCT || "10") || 10));
