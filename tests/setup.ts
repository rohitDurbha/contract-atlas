import { vi } from 'vitest';

// Added sources live in server/added-sources.json and change whenever one is
// added. Tests use the built-in list, and tests/added-sources.test.ts covers
// the added path with its own entries.
vi.mock('../server/added-sources.json', () => ({ default: [] }));
