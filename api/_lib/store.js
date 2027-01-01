// Storage for reservation requests and partner enquiries.
// Kept in one small module so the backing store can be swapped later (e.g. for a database).
// Current backend: a PRIVATE Vercel Blob store; needs env BLOB_READ_WRITE_TOKEN
// (added automatically when the store is connected to the project).
import { put, get, list } from "@vercel/blob";

const OPT = { access: "private", contentType: "application/json", addRandomSuffix: false };

export const configured = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export async function readJSON(pathname) {
  try {
    const r = await get(pathname, { access: "private" });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch (e) {
    if (e && /not.?found/i.test(String(e.name || e.message))) return null;
    throw e;
  }
}

// create = true: fails if the file already exists (used for unique references and duplicate locks)
export async function writeJSON(pathname, data, { create = false } = {}) {
  await put(pathname, JSON.stringify(data, null, 1), { ...OPT, allowOverwrite: !create });
  return data;
}

export async function listJSON(prefix, limit = 500) {
  const out = []; let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    for (const b of r.blobs) { if (out.length >= limit) break; const d = await readJSON(b.pathname); if (d) out.push(d); }
    cursor = r.hasMore && out.length < limit ? r.cursor : undefined;
  } while (cursor);
  return out;
}
