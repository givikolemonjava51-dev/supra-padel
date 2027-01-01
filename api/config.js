// Public, non-secret site settings for the browser. Analytics stay off until their IDs are set in Vercel:
//   GA4_ID (e.g. G-XXXXXXX), META_PIXEL_ID (digits). The site loads them only after the visitor agrees.
export const config = { runtime: "edge" };
export default function handler() {
  const ga = /^G-[A-Z0-9]{4,20}$/.test(process.env.GA4_ID || "") ? process.env.GA4_ID : null;
  const meta = /^\d{6,20}$/.test(process.env.META_PIXEL_ID || "") ? process.env.META_PIXEL_ID : null;
  return new Response(JSON.stringify({ ga4: ga, metaPixel: meta }), { headers: { "content-type": "application/json", "cache-control": "public, s-maxage=300" } });
}
