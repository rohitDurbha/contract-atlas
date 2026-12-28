import { GlassSelect } from './liquid-glass/glass-select';

// A compact dropdown made from the kit's glass select, used for every menu on
// the site. The kit's select takes no empty value, so "any" options are passed
// through under a stand-in and handed back as an empty string.
const ANY = '__any__';
export interface PillOption { value: string; label: string }
export function PillSelect({ label, value, options, onChange, hideLabel = false, disabled, search, className = '' }: { label: string; value: string; options: PillOption[]; onChange: (value: string) => void; hideLabel?: boolean; disabled?: boolean; search?: string; className?: string }) {
  const wrap = (v: string) => (v === '' ? ANY : v);
  return (
    <GlassSelect
      label={label}
      value={wrap(value)}
      options={options.map(o => ({ value: wrap(o.value), label: o.label }))}
      onValueChange={v => { if (v != null) onChange(v === ANY ? '' : v); }}
      disabled={disabled}
      search={search}
      tempo="quick"
      className={`pill-select ${hideLabel ? 'pill-select-bare' : ''} ${className}`}
    />
  );
}
