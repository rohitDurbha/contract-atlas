// Serves the stored role vectors in a compact form, so the browser can rank
// roles against a resume without sending the resume anywhere.
//
// Only feed roles with a vector from the current model are included, in the
// same 90-day, repost-free scope the site lists.
import { EMBEDDING_MODEL, decodeVector, feedRows } from './embeddings.js';
import { bytesBase64, quantize, type RoleVectorPack } from '../src/resumeMatch.js';
import type { Database } from './database.js';

export async function roleVectorPack(db: Database, now = new Date(), model: { name: string; dimensions: number } = EMBEDDING_MODEL): Promise<RoleVectorPack> {
  const { name, dimensions } = model;
  const rows = (await feedRows(db, now, { model: name }))
    .filter(row => row.embedding && Number(row.embedding_dimensions) === dimensions)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const ids: string[] = [], scales: number[] = [];
  const bytes = new Uint8Array(rows.length * dimensions);
  rows.forEach((row, index) => {
    const { scale, bytes: values } = quantize(decodeVector(row.embedding));
    ids.push(row.id);
    scales.push(scale);
    bytes.set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), index * dimensions);
  });
  return { model: name, dimensions, ids, scales, vectors: bytesBase64(bytes) };
}
