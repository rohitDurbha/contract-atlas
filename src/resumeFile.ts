// Reads a dropped resume into plain text on the visitor's device. Text and
// Markdown files are read directly and PDFs go through pdf.js, which is only
// downloaded when a PDF is dropped. Nothing is uploaded.

export const RESUME_FILE_TYPES = '.pdf,.txt,.md,application/pdf,text/plain,text/markdown';
// A resume is a few hundred kilobytes at most, so anything far bigger is
// probably the wrong file and would make the page slow.
export const RESUME_MAX_BYTES = 5_000_000;

export type ResumeKind = 'pdf' | 'text' | 'word' | 'other';

export function resumeKind(file: { name: string; type: string }): ResumeKind {
  const name = file.name.toLowerCase();
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (file.type.startsWith('text/') || /\.(txt|md|markdown)$/.test(name)) return 'text';
  if (/\.(docx?|odt|pages|rtf)$/.test(name)) return 'word';
  return 'other';
}

// Joins pdf.js text items into lines, starting a new line when an item says
// it ends one.
export function pdfItemsText(items: { str?: string; hasEOL?: boolean }[]): string {
  let out = '';
  for (const item of items) {
    if (typeof item.str === 'string') out += item.str;
    out += item.hasEOL ? '\n' : ' ';
  }
  return out;
}

async function readPdf(file: Blob): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const pages: string[] = [];
  // Resumes are short, so a few pages are plenty.
  for (let n = 1; n <= Math.min(pdf.numPages, 6); n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(pdfItemsText(content.items as { str?: string; hasEOL?: boolean }[]));
  }
  await task.destroy();
  return pages.join('\n');
}

export async function readResumeFile(file: File): Promise<string> {
  if (file.size > RESUME_MAX_BYTES) throw new Error('That file is larger than 5 MB. Try a PDF or text export of your resume.');
  const kind = resumeKind(file);
  if (kind === 'word') throw new Error('Word files cannot be read here yet. Save the resume as a PDF, or paste its text below.');
  if (kind === 'other') throw new Error('Drop a PDF, a .txt or a .md file, or paste the resume text below.');
  const text = kind === 'pdf' ? await readPdf(file) : await file.text();
  if (!text.trim()) throw new Error(kind === 'pdf' ? 'No text was found in that PDF. A scanned resume has no text layer, so paste the text below instead.' : 'That file is empty.');
  return text;
}
