const names = new Intl.DisplayNames(['en'], { type: 'region' });

export function countryLabel(country: string): string {
  return /^[A-Z]{2}$/.test(country) ? names.of(country) ?? country : country;
}

// The country menu by name, with roles that state no country at the end.
export function countryOptions(countries: string[]): { value: string; label: string }[] {
  const last = (value: string) => Number(value === 'Not specified');
  return countries.map(value => ({ value, label: countryLabel(value) }))
    .sort((a, b) => last(a.value) - last(b.value) || a.label.localeCompare(b.label));
}
