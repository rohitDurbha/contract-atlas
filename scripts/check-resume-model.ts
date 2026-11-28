// Run by the refresh workflow after the model is bundled. Embeds a few feed
// roles with the browser resume embedder and compares the result with the
// vectors fastembed stored for them. A low score means the browser match would
// rank roles with a mismatched model, so it is reported as a warning. The
// site itself is unaffected, so the workflow carries on.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { openSQLite } from '../server/sqlite';
import { EMBEDDING_MODEL, decodeVector, dot, embeddingText, feedRows } from '../server/embeddings';
import { hydrate } from '../server/db';
import { BUNDLED_MODEL_DIR, MODEL_FOLDER } from '../server/fastembed';
import { loadNodeResumeEmbedder } from '../server/node-resume-embedder';
import { decodePack, unit } from '../src/resumeMatch';
import { roleVectorPack } from '../server/role-vectors';

export const MIN_AGREEMENT = 0.98;
const { db, close } = openSQLite('data/atlas.sqlite', true);
try {
  const rows = (await feedRows(db, new Date(), { model: EMBEDDING_MODEL.name })).filter(r => r.embedding).slice(0, 8);
  const embedder = await loadNodeResumeEmbedder(join(BUNDLED_MODEL_DIR, MODEL_FOLDER));
  const vectors = await embedder.embed(rows.map(r => embeddingText(hydrate(r))));
  const agreement = rows.map((r, i) => Math.round(dot(unit(vectors[i]), unit(decodeVector(r.embedding))) * 10_000) / 10_000);
  // The compact pack the browser downloads should rank the same way as the stored floats.
  const pack = decodePack(await roleVectorPack(db));
  const packRows = new Map(pack.ids.map((id, i) => [id, pack.vectors[i]]));
  const packAgreement = rows.map(r => Math.round(dot(packRows.get(r.id)!, unit(decodeVector(r.embedding))) * 10_000) / 10_000);
  const lowest = Math.min(...agreement), lowestPack = Math.min(...packAgreement);
  console.log(JSON.stringify({ resumeModel: { roles: rows.length, dimensions: embedder.dimensions, lowest, lowestPack, packRoles: pack.ids.length, modelBytes: statSync(join(BUNDLED_MODEL_DIR, MODEL_FOLDER, 'model_optimized.onnx')).size } }));
  if (!rows.length || lowest < MIN_AGREEMENT || lowestPack < MIN_AGREEMENT) console.log(`::warning title=Resume match model drift::Browser vectors agree with stored ones down to ${lowest}, pack ${lowestPack}.`);
} catch (error) {
  console.log(`::warning title=Resume match model check failed::${error instanceof Error ? error.message : error}`);
} finally { close(); }
