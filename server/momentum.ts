// Shared by the trends page and the weekly market summary, with no imports so
// both the browser bundle and the server can load it.
export type Momentum = 'rising' | 'falling' | 'steady' | 'new';

// Compares the share of roles that mention a skill in the last four weeks
// with its share in the four before, so a busy month does not make every
// skill look like it is rising. A skill is only called rising or cooling when
// it appears in at least four roles across both windows and its share moved
// by a quarter or more.
export function skillMomentum(recent: number, prior: number, recentTotal: number, priorTotal: number): Momentum {
  if (!recentTotal || !priorTotal || recent + prior < 4) return 'steady';
  if (prior === 0) return 'new';
  const ratio = (recent / recentTotal) / (prior / priorTotal);
  return ratio >= 1.25 ? 'rising' : ratio <= 0.8 ? 'falling' : 'steady';
}
