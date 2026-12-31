import type { KeyboardEvent, ReactNode, SyntheticEvent } from 'react';
import { useAuth } from './auth';
import { navigate } from './shell';

// Wraps a feed page. Everything stays visible, but for a visitor who has not
// signed in, using any control on it (a filter, the search box, a category, the
// sort, the MCP pill) opens the sign-up form. Controls inside an element marked
// data-open, such as the sign-up panel itself and the few roles shown in full,
// keep working.
const CONTROL = 'button, a[href], input, select, textarea, summary, label, [role="button"], [role="tab"], [role="option"], [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="listbox"], [role="menuitem"]';
// Keys that move around the page or leave it alone still work, so a keyboard
// can reach the sign-up buttons.
const PASS = new Set(['Tab', 'Shift', 'Escape', 'Alt', 'Meta', 'Control', 'CapsLock', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

export function SignInGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const locked = auth.ready && auth.locked;
  const control = (e: SyntheticEvent) => {
    if (!locked) return false;
    const el = (e.target as Element | null)?.closest?.(CONTROL);
    return !!el && !el.closest('[data-open]');
  };
  const signUp = () => void navigate(`/signup?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  const stop = (e: SyntheticEvent) => { e.preventDefault(); e.stopPropagation(); };
  // A press is held back so menus and inputs do not open under it, and the
  // click that follows opens the sign-up form.
  const press = (e: SyntheticEvent) => { if (control(e)) stop(e); };
  const click = (e: SyntheticEvent) => { if (control(e)) { stop(e); signUp(); } };
  const key = (e: KeyboardEvent) => { if (!PASS.has(e.key) && control(e)) { stop(e); signUp(); } };
  return (
    <div className="sign-in-gate" onPointerDownCapture={press} onMouseDownCapture={press} onTouchStartCapture={press} onClickCapture={click} onKeyDownCapture={key}>
      {children}
    </div>
  );
}
