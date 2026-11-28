// Loads the browser resume embedder in Node, with the same ONNX Runtime Web
// build and the same pooling the site uses. The tests run it on a tiny model
// and the refresh workflow runs it on the bundled bge-small model, to prove
// that vectors made in a browser line up with the stored role vectors.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createResumeEmbedder, type OrtRuntime, type ResumeEmbedder } from '../src/resumeEmbedder.js';

export const ORT_WASM_SOURCE = 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm';

export async function loadNodeResumeEmbedder(modelDir: string): Promise<ResumeEmbedder> {
  const [ort, { Tokenizer }] = await Promise.all([import('onnxruntime-web/wasm'), import('@huggingface/tokenizers')]);
  ort.env.wasm.numThreads = 1;
  // Node cannot fetch the binary by URL the way a browser does, so it is handed over directly.
  ort.env.wasm.wasmBinary = readFileSync(ORT_WASM_SOURCE);
  const json = (name: string) => JSON.parse(readFileSync(join(modelDir, name), 'utf8'));
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(join(modelDir, 'model_optimized.onnx'))));
  return createResumeEmbedder(ort as unknown as OrtRuntime, session, new Tokenizer(json('tokenizer.json'), json('tokenizer_config.json')));
}
