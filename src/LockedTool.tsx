import { LockKeyhole } from 'lucide-react';
import { GlassButton } from './components/liquid-glass';
import { navigate } from './shell';

// Shown in place of a tool page to a visitor who has not signed in. The tools
// are built on the roles themselves, so they open with an account.
export function LockedTool({ title, text }: { title: string; text: string }) {
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  return (
    <div className="locked-tool">
      <div className="locked-panel" role="region" aria-label={title} data-open>
        <LockKeyhole size={20} strokeWidth={1.75} />
        <h3>{title}</h3>
        <p>{text}</p>
        <div className="locked-actions">
          <button className="view-pill" onClick={() => void navigate(`/signup?next=${next}`)}>Create a free account</button>
          <GlassButton size="sm" onClick={() => void navigate(`/login?next=${next}`)}>Sign in</GlassButton>
        </div>
      </div>
    </div>
  );
}
