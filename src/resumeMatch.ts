// Ranks feed roles against a resume entirely in the browser.
//
// The site downloads the stored bge-small vector of every feed role once
// (from /api/role-vectors), embeds the resume on the visitor's device with the
// same model, and orders roles by cosine similarity. The resume text and its
// vector never leave the page. These helpers hold no browser state, so the
// tests run them in Node.

import type { Job } from './types';

export const RESUME_MIN_CHARS = 80;
// A long resume is cut here. Eight chunks of about 1,200 characters each keep
// the in-browser model to a few seconds on a laptop.
export const RESUME_MAX_CHARS = 9_600;
export const RESUME_CHUNK_CHARS = 1_200;
export const RESUME_MATCHES = 18;

// The compact vector pack the API serves. Each vector is scaled so its largest
// value is 127 and sent as signed bytes, which keeps a full feed near 300 KB
// while changing cosine scores by well under 0.01.
export interface RoleVectorPack {
  model: string;
  dimensions: number;
  ids: string[];
  scales: number[];
  // Base64 of every role's int8 values, one role after another.
  vectors: string;
}

export interface RoleVectors { model: string; dimensions: number; ids: string[]; vectors: Float32Array[] }

export function unit(vector: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
  const out = new Float32Array(vector.length);
  const norm = Math.sqrt(sum);
  if (!norm) return out;
  for (let i = 0; i < vector.length; i++) out[i] = vector[i] / norm;
  return out;
}

function base64Bytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Turns one float vector into the scale and signed bytes the pack stores.
export function quantize(vector: ArrayLike<number>): { scale: number; bytes: Int8Array } {
  let max = 0;
  for (let i = 0; i < vector.length; i++) max = Math.max(max, Math.abs(vector[i]));
  const bytes = new Int8Array(vector.length);
  if (!max) return { scale: 0, bytes };
  const scale = Number((max / 127).toPrecision(7));
  for (let i = 0; i < vector.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round(vector[i] / scale)));
  return { scale, bytes };
}

export function decodePack(pack: RoleVectorPack): RoleVectors {
  const { dimensions, ids, scales } = pack;
  if (!Number.isInteger(dimensions) || dimensions < 1) throw new Error('The role vectors have no size.');
  if (ids.length !== scales.length) throw new Error('The role vectors do not line up with their ids.');
  const raw = base64Bytes(pack.vectors);
  if (raw.length !== ids.length * dimensions) throw new Error('The role vectors are the wrong length.');
  const signed = new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  const vectors = ids.map((_, row) => {
    const values = new Float32Array(dimensions);
    for (let i = 0; i < dimensions; i++) values[i] = signed[row * dimensions + i] * scales[row];
    return unit(values);
  });
  return { model: pack.model, dimensions, ids, vectors };
}

// Plain resume text with layout noise removed, cut to the length the browser embeds.
export function cleanResume(text: string): string {
  return text.replace(/\u0000/g, ' ').replace(/[ \t\f\v ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim().slice(0, RESUME_MAX_CHARS);
}

// bge-small reads at most 512 tokens, so a resume is embedded in chunks that
// end on a line break or a space where one is near.
export function chunkResume(text: string, size = RESUME_CHUNK_CHARS): string[] {
  const clean = cleanResume(text);
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
      if (cut > size * 0.6) end = start + cut;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    start = end;
  }
  return chunks;
}

// One vector for the whole resume, the normalized mean of its chunks.
export function resumeVector(chunks: Float32Array[]): Float32Array {
  if (!chunks.length) throw new Error('The resume produced no vectors.');
  const sum = new Float32Array(chunks[0].length);
  for (const chunk of chunks) {
    if (chunk.length !== sum.length) throw new Error('The resume chunks have different sizes.');
    const u = unit(chunk);
    for (let i = 0; i < sum.length; i++) sum[i] += u[i];
  }
  return unit(sum);
}

export interface RankedRole { id: string; similarity: number }

export function rankRoles(resume: Float32Array, roles: RoleVectors, limit = RESUME_MATCHES): RankedRole[] {
  if (resume.length !== roles.dimensions) throw new Error(`The resume vector has ${resume.length} values but roles have ${roles.dimensions}.`);
  const query = unit(resume);
  const scored = roles.ids.map((id, row) => {
    let sum = 0;
    const v = roles.vectors[row];
    for (let i = 0; i < v.length; i++) sum += v[i] * query[i];
    return { id, similarity: Math.round(sum * 1000) / 1000 };
  });
  scored.sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id));
  return scored.slice(0, limit);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Which of a role's listed skills the resume mentions. Skills are matched as
// whole words, case-insensitively, so "R" does not match every word with an r
// and "C++" or ".NET" still match.
export function skillOverlap(resume: string, skills: string[]): { matched: string[]; missing: string[] } {
  const text = ` ${resume.toLowerCase()} `;
  const matched: string[] = [], missing: string[] = [];
  for (const skill of skills) {
    const name = skill.trim();
    if (!name) continue;
    const pattern = new RegExp(`(^|[^a-z0-9+#])${escapeRegExp(name.toLowerCase())}(?=$|[^a-z0-9+#])`);
    (pattern.test(text) ? matched : missing).push(name);
  }
  return { matched, missing };
}

export interface ResumeResult { job: Job; matched: string[]; missing: string[] }

// The most common skills that top roles list and the resume does not mention.
export function topGaps(results: ResumeResult[], limit = 8): { skill: string; roles: number }[] {
  const counts = new Map<string, { skill: string; roles: number }>();
  for (const r of results) for (const skill of r.missing) {
    const key = skill.toLowerCase();
    const entry = counts.get(key) ?? { skill, roles: 0 };
    entry.roles++;
    counts.set(key, entry);
  }
  return [...counts.values()].filter(e => e.roles > 1).sort((a, b) => b.roles - a.roles || a.skill.localeCompare(b.skill)).slice(0, limit);
}
