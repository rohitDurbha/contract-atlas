// Sources give a country as a code, a name or nothing at all, so each role's
// country is stored as one ISO code. A role with no stated country is placed
// by its location, such as "Austin, TX" or "Basel, Basel-Stadt (On-Site)".
const NAMES = new Map<string, string>();
{
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  // EU, UN and ZZ are listed as regions but are not countries, and UK, like a
  // few retired codes, shares its name with the code in use.
  const skip = new Set(['EU', 'EZ', 'UN', 'UK', 'ZZ', 'QO', 'XA', 'XB',
    'AN', 'BU', 'CS', 'DD', 'DY', 'FX', 'HV', 'NH', 'NT', 'RH', 'SU', 'TP', 'VD', 'YD', 'YU', 'ZR']);
  for (const a of letters) for (const b of letters) {
    const code = a + b;
    if (skip.has(code)) continue;
    const name = names.of(code);
    if (!name) continue;
    // "Myanmar (Burma)" is also known by the first name alone.
    for (const form of [name, name.replace(/\s*\(.*\)$/, '')]) if (!NAMES.has(key(form))) NAMES.set(key(form), code);
  }
  const extra: Record<string, string> = { usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', 'united states of america': 'US', uk: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB', 'czech republic': 'CZ', 'republic of ireland': 'IE', 'the netherlands': 'NL', uae: 'AE', 'hong kong': 'HK', turkey: 'TR' };
  for (const [name, code] of Object.entries(extra)) NAMES.set(name, code);
}
const CODES = new Set(NAMES.values());

// Regions as they appear at the end of a location. Codes must be upper case.
const REGION_CODES: Record<string, string> = {
  US: 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY',
  CA: 'AB BC MB NB NL NS NT NU ON PE QC SK YT',
  // Indian codes that a US state or Canadian province also uses are left out.
  IN: 'AP BR DL GJ HR JH KA KL MH MP OD PB RJ TG TS UP WB',
  PR: 'PR',
};
const REGION_NAMES: Record<string, string> = {
  US: 'Alabama,Alaska,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,District of Columbia,Florida,Georgia,Hawaii,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming',
  CA: 'Alberta,British Columbia,Manitoba,New Brunswick,Newfoundland and Labrador,Nova Scotia,Ontario,Prince Edward Island,Quebec,Saskatchewan,Toronto,Vancouver,Montreal',
  IN: 'Andhra Pradesh,Bihar,Delhi,Gujarat,Haryana,Karnataka,Kerala,Madhya Pradesh,Maharashtra,Odisha,Punjab,Rajasthan,Tamil Nadu,Telangana,Uttar Pradesh,West Bengal',
  GB: 'Greater London,London,Fife Region,Fife,Greater Manchester,West Midlands,Berkshire,Cambridgeshire,Oxfordshire,Surrey',
  CH: 'Basel-Stadt,Basel City,Basel-Landschaft,Aargau,Zurich,Geneva,Vaud,Zug',
  IE: 'Dublin,County Dublin,Cork,County Cork,Galway',
  BR: 'São Paulo,Rio de Janeiro,Minas Gerais,Santa Catarina,Bahia,Piauí,Paraná,Rio Grande do Sul',
  MX: 'Mexico City,Jalisco,Nuevo León,Ciudad de México',
  CO: 'Antioquia,Bogotá D.C.,Distrito Capital,Bogotá',
  CR: 'Heredia,Heredia Province,San José Province',
  PH: 'National Capital Region,Metro Manila',
};
const REGIONS = new Map<string, string>();
for (const [country, names] of Object.entries(REGION_NAMES)) for (const name of names.split(',')) REGIONS.set(key(name), country);
const CODE_REGIONS = new Map<string, string>();
for (const [country, codes] of Object.entries(REGION_CODES)) for (const code of codes.split(' ')) CODE_REGIONS.set(code, country);
// Cities whose state code means a US state, such as "Chennai, TN".
const INDIAN_CITIES = /^(chennai|coimbatore|madurai|panaji|raipur|bengaluru|bangalore|hyderabad|mumbai|pune|gurugram|gurgaon|noida|new delhi)$/;

function key(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The ISO code for a country name or code, or null when it names no country. */
export function countryCode(value: unknown): string | null {
  const text = String(value ?? '').trim();
  const upper = text.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && CODES.has(upper)) return upper;
  return NAMES.get(key(text)) ?? null;
}

/** The country a location is in, or null when its text does not say. */
export function placeCountry(location: string): string | null {
  // "Austin, Texas (Hybrid)" ends in a work mode, and "A; B" lists two places.
  const parts = location.split(';')[0].replace(/\([^)]*\)/g, '').split(',').map(p => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const last = parts[parts.length - 1];
  if (INDIAN_CITIES.test(key(parts[0])) && parts.length < 3) return 'IN';
  // A US state comes before a country of the same name, such as Georgia.
  return CODE_REGIONS.get(last) ?? REGIONS.get(key(last)) ?? (/^(US|UK|GB)$/.test(last) || last.length > 2 ? countryCode(last) : null);
}

// Countries that staffing boards tag in a title when they hire offshore, such
// as Insight Global's "Cognos Developer - INTL India", whose location is the
// US office that recruits for it. Only these are read, so a title naming a US
// state or a common word that is also a country is never moved.
const OFFSHORE = ['India', 'Brazil', 'Colombia', 'Mexico', 'Philippines', 'Poland', 'Argentina', 'Costa Rica', 'Chile', 'Peru', 'Guatemala', 'Romania', 'Ukraine', 'Vietnam', 'Malaysia', 'Pakistan', 'Portugal', 'Uruguay'];
const OFFSHORE_WORD = new RegExp(`(?<!new )\\b(${OFFSHORE.join('|')})\\b`, 'gi');
const INTL = /\bINTL\b|\bintl\.|\binternational\b/i;

/** The offshore country a title tags, or null. A country counts when the title
 * also says INTL, or when the country is set off at the start ("India - C++
 * Developer") or the end ("Data Engineer - INDIA", "(Bangalore, India)"). The
 * first country named wins, so "INTL Colombia/Brazil" is Colombia. */
export function titleCountry(title: string | null | undefined): string | null {
  const text = String(title ?? '').replace(/[*\s]+$/, '');
  const intl = INTL.test(text);
  for (const match of text.matchAll(OFFSHORE_WORD)) {
    const before = text.slice(0, match.index).trimEnd();
    const after = text.slice(match.index! + match[0].length).trimStart();
    const leads = !before && /^[-\u2013\u2014:|]/.test(after);
    const ends = /[-\u2013\u2014(,/]$/.test(before) && /^\)?$/.test(after);
    if (intl || leads || ends) return countryCode(match[1]);
  }
  return null;
}

const DISPLAY = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

/** The place shown for a role. An offshore role keeps the address of the office
 * that recruits for it, so "Cognos Developer - INTL India" was listed in
 * "Orlando, FL" and a location search for India missed it. When the title tags
 * a country that the location does not name, the country is shown instead. */
export function jobLocation(location: string, title?: string | null): string {
  const tagged = titleCountry(title);
  if (!tagged || placeCountry(location) === tagged) return location;
  return DISPLAY.of(tagged) ?? location;
}

/** The country stored for a role. An offshore country tagged in the title comes
 * first, then the country the listing states, then its location, and the
 * source's own country only when the listing says nothing about where it is. */
export function jobCountry(stated: string | null | undefined, location: string, fallback: string, title?: string | null): string {
  const found = titleCountry(title) ?? countryCode(stated) ?? placeCountry(location);
  if (found) return found;
  if (!stated) return countryCode(fallback) ?? fallback;
  return /specified|unknown/i.test(stated) ? 'Not specified' : stated;
}
