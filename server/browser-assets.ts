// Copies the bge-small model the refresh bundles in data/model into the built
// site, so the in-browser resume match runs the very model that embedded the
// roles and needs no third-party download. Vite already emits the ONNX
// Runtime Web binary as an asset of the page bundle.
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLED_MODEL_DIR, MODEL_FOLDER } from './fastembed.js';
import { BROWSER_MODEL_FILES, BROWSER_MODEL_PATH } from '../src/resumeEmbedder.js';

export interface BrowserAssetReport { model: boolean; bytes: number; missing: string[] }

export function copyBrowserAssets(outDir: string, options: { modelDir?: string } = {}): BrowserAssetReport {
  const modelDir = join(options.modelDir ?? BUNDLED_MODEL_DIR, MODEL_FOLDER);
  const report: BrowserAssetReport = { model: false, bytes: 0, missing: [] };
  const copy = (from: string, to: string) => {
    mkdirSync(join(to, '..'), { recursive: true });
    copyFileSync(from, to);
    report.bytes += statSync(to).size;
  };
  const missing = BROWSER_MODEL_FILES.filter(file => !existsSync(join(modelDir, file)));
  if (missing.length) report.missing.push(...missing.map(file => join(modelDir, file)));
  else {
    for (const file of BROWSER_MODEL_FILES) copy(join(modelDir, file), join(outDir, BROWSER_MODEL_PATH, file));
    report.model = true;
  }
  return report;
}
