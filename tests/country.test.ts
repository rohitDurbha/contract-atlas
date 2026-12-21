import { describe, it, expect } from 'vitest';
import { countryCode, jobCountry, placeCountry } from '../server/country';
import { openSQLite } from '../server/sqlite';
import { ensureDB, jobFeed, jobStatement } from '../server/db';
import { classify, makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';
import { countryOptions } from '../src/countryLabel';

describe('country names', () => {
  it('turns names and codes into one code', () => {
    expect(['US', 'United States', 'usa', 'U.S.', 'Canada', 'CA', 'UK', 'Costa Rica', 'India'].map(countryCode))
      .toEqual(['US', 'US', 'US', 'US', 'CA', 'CA', 'GB', 'CR', 'IN']);
    expect(['Germany', 'Vietnam', 'Serbia', 'Russia', 'Myanmar', 'France', 'Benin'].map(countryCode)).toEqual(['DE', 'VN', 'RS', 'RU', 'MM', 'FR', 'BJ']);
    expect(['Not specified', '- None Specified -', 'Worldwide', '', null, 'ZZ', 'QQ'].map(countryCode)).toEqual(Array(7).fill(null));
  });

  it('reads the country from a location', () => {
    const cases: Record<string, string | null> = {
      'Atlanta, GA': 'US', 'Atlanta, Georgia (Hybrid)': 'US', 'San Jose, CA': 'US', 'Wilmington, DE': 'US', 'Indianapolis, IN': 'US',
      'Toronto, ON': 'CA', Toronto: 'CA', 'Vancouver, WA': 'US', 'Laval, QC': 'CA', 'Montreal , Quebec': 'CA', 'Hyderabad , TG': 'IN', 'Bangalore, BR': 'IN', 'Chennai, TN': 'IN', 'Nashville, TN': 'US',
      'Bengaluru, Karnataka (On-Site)': 'IN', 'Basel, Basel-Stadt (On-Site)': 'CH', 'London, Greater London (Hybrid)': 'GB', 'London, ON': 'CA',
      'Dublin, Dublin (Hybrid)': 'IE', 'Dublin, CA': 'US', 'Leven, Fife Region (On-Site)': 'GB', 'São Paulo, São Paulo': 'BR', 'Bogotá D.C., Bogotá D.C.': 'CO',
      'Guadalajara, Jalisco': 'MX', 'Bayan Lepas, Penang, Malaysia': 'MY', 'Ridgefield, Connecticut, US': 'US', 'New York, NY, United States': 'US',
      'Washington, DC': 'US', '(On-Site)': null, 'Remote (Remote)': null, 'Location not specified': null, 'Somewhere, Nowhere': null,
    };
    for (const [place, code] of Object.entries(cases)) expect([place, placeCountry(place)]).toEqual([place, code]);
  });

  it('trusts the country a listing states, then its location, then the source default', () => {
    expect(jobCountry('Canada', 'Toronto, Ontario', 'US')).toBe('CA');
    expect(jobCountry('Not specified', 'Austin, TX', 'US')).toBe('US');
    expect(jobCountry(undefined, 'Basel, Basel City (Hybrid)', 'US')).toBe('CH');
    expect(jobCountry(undefined, 'Remote (Remote)', 'US')).toBe('US');
    expect(jobCountry('Not specified', 'Somewhere', 'US')).toBe('Not specified');
    expect(jobCountry('- None Specified -', 'Somewhere', 'US')).toBe('Not specified');
    expect(jobCountry('Worldwide', 'Worldwide', 'US')).toBe('Worldwide');
  });
});

describe('country filter', () => {
  it('finds every role in a country whichever way it is asked for', async () => {
    const { db, close } = openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.exec('DELETE FROM jobs'); // the built in seed roles
      const now = new Date().toISOString();
      const add = (id: string, location: string, country?: string) => jobStatement(db, makeJob(SOURCES[0], { sourceJobId: id, title: `Software Engineer ${id}`, applyUrl: `https://example.com/${id}`, postedAt: now, location, country }, now)!).run();
      await add('a', 'Austin, TX', 'Not specified');
      await add('b', 'Seattle, WA', 'United States');
      await add('c', 'Toronto, ON', 'Not specified');
      await add('d', 'Toronto, Ontario', 'Canada');
      const ask = async (country: string) => (await jobFeed(db, new URLSearchParams({ country }))).jobs.map(j => j.sourceJobId).sort();
      expect(await ask('US')).toEqual(['a', 'b']);
      expect(await ask('United States')).toEqual(['a', 'b']);
      expect(await ask('Canada')).toEqual(['c', 'd']);
      expect((await jobFeed(db, new URLSearchParams())).facets.countries).toEqual(['CA', 'US']);
    } finally { close(); }
  });

  it('lists full names in the menu, with unknown places last', () => {
    expect(countryOptions(['CA', 'Not specified', 'US', 'IN', 'Worldwide'])).toEqual([
      { value: 'CA', label: 'Canada' }, { value: 'IN', label: 'India' }, { value: 'US', label: 'United States' },
      { value: 'Worldwide', label: 'Worldwide' }, { value: 'Not specified', label: 'Not specified' },
    ]);
  });
});

describe('role categories', () => {
  it('does not read a word inside another word', () => {
    expect(['Senior PLC Programmer', 'Senior SDET', 'Linux Administrator', 'QA Tester'].map(t => classify(t))).toEqual(Array(4).fill('Engineering & IT'));
    expect(['AI Red Teamer III', 'AI Pen Tester', 'Senior Full-Stack Lead', 'Développeur Full stack', 'Solution Architect – II – AWS / Agentic AI'].map(t => classify(t))).toEqual(Array(5).fill('Engineering & IT'));
    expect(['AI Coach', 'Data Architect', 'Architectural Drafter'].map(t => classify(t))).toEqual(['Business & Operations', 'Data & Analytics', 'Business & Operations']);
    expect(classify('Integrated Production Writer')).toBe('Business & Operations');
    expect(classify('AI Product Manager')).toBe('Product & Operations');
    expect(classify('Programs Lead')).toBe('Product & Operations');
    expect(classify('Staff UX Researcher')).toBe('Design & Creative');
    expect(classify('Laboratory Assistant')).toBe('Science & Healthcare');
  });
});
