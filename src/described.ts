// Described search on the Full-time and Startups feeds. The page sends the
// description to /api/<feed>/described, which ranks every role of that feed
// by meaning, and then orders the roles that pass its other filters by how
// close they are. If the server cannot rank by meaning, the page falls back
// to matching the words of the description.
import { useRef, useState } from 'react';
import { DESCRIBE_MAX_CHARS, type SearchMode } from './searchMode';
import type { FeedSearch } from './types';

export type DescribedAnswer = { mode: 'semantic'; matches: [string, number][] } | { mode: 'keyword'; fallback: string };
export interface Described { text: string; loading: boolean; answer: DescribedAnswer | null }

export function useDescribed(feed: 'fulltime' | 'startups') {
  const [mode, setMode] = useState<SearchMode>('keyword');
  const [described, setDescribed] = useState<Described | null>(null);
  const latest = useRef('');
  async function run(raw: string) {
    const text = raw.trim().slice(0, DESCRIBE_MAX_CHARS);
    latest.current = text;
    if (!text) { setDescribed(null); return; }
    setDescribed({ text, loading: true, answer: null });
    let answer: DescribedAnswer;
    try {
      const response = await fetch(`/api/${feed}/described?q=${encodeURIComponent(text)}`);
      answer = response.ok ? await response.json() as DescribedAnswer : { mode: 'keyword', fallback: response.status === 401 ? 'Sign in to describe a role.' : 'Semantic search is not available right now.' };
    } catch {
      answer = { mode: 'keyword', fallback: 'Semantic search is not available right now.' };
    }
    if (latest.current === text) setDescribed({ text, loading: false, answer });
  }
  function clear() { latest.current = ''; setDescribed(null); }
  return { mode, setMode, described, run, clear };
}

/**
 * Orders roles by a described search. With semantic ranks, roles closest to the
 * description come first and roles without a vector keep their order at the
 * end. The similarity of each ranked role is returned for its card.
 */
export function rankDescribed<T extends { id: string }>(roles: T[], answer: DescribedAnswer | null): { roles: T[]; similarity: Map<string, number>; search?: FeedSearch } {
  if (!answer || answer.mode !== 'semantic') return { roles, similarity: new Map(), search: answer ? { mode: 'keyword', fallback: answer.fallback } : undefined };
  const similarity = new Map(answer.matches);
  const ranked = roles.filter(r => similarity.has(r.id)).sort((a, b) => similarity.get(b.id)! - similarity.get(a.id)!);
  const waiting = roles.filter(r => !similarity.has(r.id));
  return { roles: [...ranked, ...waiting], similarity, search: { mode: 'semantic', rolesWithoutVectors: waiting.length } };
}
