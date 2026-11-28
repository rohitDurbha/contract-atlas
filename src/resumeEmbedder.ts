// Runs bge-small in the browser with ONNX Runtime Web, so a resume can be
// embedded on the visitor's device.
//
// The site serves the same quantized model file the refresh embeds roles with
// (copied into /models/bge-small-en-v1.5 at build time), and this module pools
// it the same way fastembed does, taking the [CLS] token's hidden state and
// scaling it to unit length. Role and resume vectors are therefore comparable.
// The runtime and the files are passed in, so the tests and the workflow check
// run this exact code in Node.
import { unit } from './resumeMatch';

export const BROWSER_MODEL_PATH = '/models/bge-small-en-v1.5/';
export const BROWSER_MODEL_FILES = ['model_optimized.onnx', 'tokenizer.json', 'tokenizer_config.json'] as const;
const MAX_TOKENS = 512;

// The small slice of onnxruntime-web this module uses.
export interface OrtTensor { dims: readonly number[]; data: unknown }
export interface OrtSession { inputNames: readonly string[]; run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>> }
export interface OrtRuntime {
  Tensor: new (type: 'int64', data: BigInt64Array, dims: number[]) => OrtTensor;
  InferenceSession: { create(model: Uint8Array): Promise<OrtSession> };
}
export interface TextTokenizer { encode(text: string): { ids: number[]; attention_mask: number[] } }

export interface ResumeEmbedder { dimensions: number; embed(texts: string[]): Promise<Float32Array[]> }

// Keeps the first tokens and the closing [SEP], since the model reads at most 512.
export function truncateTokens(ids: number[], mask: number[], max = MAX_TOKENS): { ids: number[]; mask: number[] } {
  if (ids.length <= max) return { ids, mask };
  return { ids: [...ids.slice(0, max - 1), ids[ids.length - 1]], mask: [...mask.slice(0, max - 1), mask[mask.length - 1]] };
}

export function createResumeEmbedder(ort: OrtRuntime, session: OrtSession, tokenizer: TextTokenizer): ResumeEmbedder {
  const wantsTypes = session.inputNames.includes('token_type_ids');
  let dimensions = 0;
  return {
    get dimensions() { return dimensions; },
    async embed(texts) {
      const out: Float32Array[] = [];
      // One text at a time, so nothing is padded and memory stays small.
      for (const text of texts) {
        const encoded = tokenizer.encode(text);
        const { ids, mask } = truncateTokens(encoded.ids, encoded.attention_mask);
        const tensor = (values: number[]) => new ort.Tensor('int64', BigInt64Array.from(values, v => BigInt(v)), [1, values.length]);
        const feeds: Record<string, OrtTensor> = { input_ids: tensor(ids), attention_mask: tensor(mask) };
        if (wantsTypes) feeds.token_type_ids = tensor(ids.map(() => 0));
        const result = await session.run(feeds);
        const hidden = result.last_hidden_state ?? Object.values(result)[0];
        if (!hidden || hidden.dims.length !== 3) throw new Error('The model did not return hidden states.');
        const size = hidden.dims[2];
        dimensions = size;
        out.push(unit((hidden.data as Float32Array).subarray(0, size)));
      }
      return out;
    },
  };
}

export type LoadStage = 'runtime' | 'model' | 'ready';

let loading: Promise<ResumeEmbedder> | null = null;

// Loads the runtime, tokenizer and model once per page. The model is about
// 66 MB and the browser caches it after the first visit.
export function loadBrowserEmbedder(onStage?: (stage: LoadStage) => void): Promise<ResumeEmbedder> {
  loading ??= (async () => {
    onStage?.('runtime');
    const [ort, { Tokenizer }] = await Promise.all([import('onnxruntime-web/wasm'), import('@huggingface/tokenizers')]);
    // Threads need cross-origin isolation, which the site does not turn on.
    // Vite emits the runtime's .wasm file beside the bundle, which is where
    // ONNX Runtime Web looks for it by default.
    ort.env.wasm.numThreads = 1;
    onStage?.('model');
    const file = async (name: string) => {
      const response = await fetch(BROWSER_MODEL_PATH + name);
      if (!response.ok) throw new Error(`The resume model is not available on this deploy (${name} answered HTTP ${response.status}).`);
      return response;
    };
    const [model, tokenizerJson, tokenizerConfig] = await Promise.all([
      file('model_optimized.onnx').then(r => r.arrayBuffer()),
      file('tokenizer.json').then(r => r.json()),
      file('tokenizer_config.json').then(r => r.json()),
    ]);
    const session = await ort.InferenceSession.create(new Uint8Array(model));
    onStage?.('ready');
    return createResumeEmbedder(ort as unknown as OrtRuntime, session, new Tokenizer(tokenizerJson, tokenizerConfig));
  })().catch(error => { loading = null; throw error; });
  return loading;
}
