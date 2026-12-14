import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/startup/startup.css', import.meta.url), 'utf8');
const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';

describe('StartupAtlas layout on narrow screens', () => {
  // On phones the company header stacks into a column whose items size to
  // their text, so a long focus line pushed the page sideways (480px wide on
  // a 390px phone) until it was held to the header width.
  it('keeps the company focus line inside its header so it truncates', () => {
    const focus = rule('.sa-group-focus');
    expect(focus).toContain('text-overflow:ellipsis');
    expect(focus).toContain('min-width:0');
    expect(focus).toContain('max-width:100%');
  });
});
