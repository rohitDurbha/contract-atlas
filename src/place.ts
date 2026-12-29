/** A place search matches the way the contract feed does: the words appear in the role's location. */
export function placeMatches(location: string | null | undefined, place: string): boolean {
  const q = place.trim().toLowerCase();
  return !q || (location ?? '').toLowerCase().includes(q);
}
