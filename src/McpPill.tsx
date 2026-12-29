import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, KeyRound, Plug } from 'lucide-react';
import { GlassButton, GlassTabs } from './components/liquid-glass';
import { SPRING, navigate } from './shell';
import { authPost, useAuth } from './auth';

// The MCP pill above the roles on every page. It opens a glass panel with the
// tools for that page, the server address, a connection key for the signed-in
// visitor and commands to copy into Claude Code, Cursor or Claude Desktop.
type Page = 'contract' | 'fulltime' | 'startups';
const TOOLS: Record<Page, [string, string][]> = {
  contract: [['search_jobs', 'Search contract roles by keyword and filters'], ['semantic_search', 'Describe the work you want in plain words'], ['get_job', 'One role with its full description and link'], ['estimate_pay', 'Estimate pay for a role'], ['match_resume', 'Roles that fit a resume'], ['market_trends', 'Skills and pay over recent weeks']],
  fulltime: [['search_fulltime_roles', 'Full-time roles from company boards, by words, recency, family and remote']],
  startups: [['search_startup_roles', 'Roles at fast-growing startups, by words, recency, company and remote']],
};
type Client = 'code' | 'json' | 'desktop';

function CopyLine({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="mcp-copy">
      <code>{text}</code>
      <button type="button" aria-label={`Copy ${label}`} onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* clipboard blocked */ } }}>{done ? <Check size={13} /> : <Copy size={13} />}</button>
    </div>
  );
}

export function McpPill({ page }: { page: Page }) {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [client, setClient] = useState<Client>('code');
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // The panel hangs from the pill's right edge; when the pill sits far to the
  // left it slides right so the whole panel stays on screen.
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!open) { setShift(0); return; }
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const wrap = box.current?.getBoundingClientRect();
      if (!wrap) return;
      const left = wrap.right - el.offsetWidth;
      setShift(left < 12 ? Math.round(12 - left) : 0);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      setOpen(false);
      // The tap that closes the panel does nothing else, so a role card under
      // the finger does not open as well.
      const swallow = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 600);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  const url = `${window.location.origin}/api/mcp`;
  const bearer = auth.enabled ? (key || 'YOUR_KEY') : '';
  const command = client === 'code'
    ? `claude mcp add --transport http nautilus ${url}${bearer ? ` --header "Authorization: Bearer ${bearer}"` : ''}`
    : client === 'json'
      ? JSON.stringify({ mcpServers: { nautilus: { url, ...(bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : {}) } } }, null, 2)
      : JSON.stringify({ mcpServers: { nautilus: { command: 'npx', args: ['-y', 'mcp-remote', url, ...(bearer ? ['--header', `Authorization:Bearer ${bearer}`] : [])] } } }, null, 2);

  async function createKey() {
    setError('');
    try { setKey((await authPost<{ key: string }>('/api/auth/mcp-key')).key); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  return (
    <div className="mcp-wrap" ref={box}>
      <GlassButton size="sm" icon={<Plug size={14} strokeWidth={1.75} />} iconPosition="start" aria-expanded={open} aria-label="MCP" onClick={() => setOpen(o => !o)}><span className="mcp-label">MCP</span></GlassButton>
      <AnimatePresence>
        {open && (
          <motion.div ref={panel} style={shift ? { right: -shift } : undefined} className="mcp-panel" role="dialog" aria-label="Connect your AI agent with MCP" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }} transition={SPRING}>
            <h3>Connect your AI agent</h3>
            <p>Nautilus is an MCP server. Add it to your agent and ask it for roles in plain words.</p>
            <ul className="mcp-tools">{TOOLS[page].map(([name, text]) => <li key={name}><code>{name}</code><span>{text}</span></li>)}</ul>
            <div className="mcp-step"><span>Server address</span><CopyLine text={url} label="the server address" /></div>
            {auth.enabled && <div className="mcp-step"><span>Your connection key</span>
              {!auth.signedIn ? <button type="button" className="view-pill mcp-key-button" onClick={() => void navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`)}><KeyRound size={13} />Sign in to create a key</button>
                : key ? <><CopyLine text={key} label="your connection key" /><small>Shown once. Keep it private, like a password. Deleting your account turns it off.</small></>
                  : <button type="button" className="view-pill mcp-key-button" onClick={createKey}><KeyRound size={13} />Create a connection key</button>}
              {error && <small className="mcp-error">{error}</small>}
            </div>}
            <div className="mcp-step"><span>Add it to your agent</span>
              <GlassTabs<Client> size="sm" aria-label="MCP client" value={client} onValueChange={setClient} options={[{ value: 'code', label: 'Claude Code' }, { value: 'json', label: 'Cursor and others' }, { value: 'desktop', label: 'Claude Desktop' }]} />
              <CopyLine text={command} label="the setup" />
              <small>{client === 'code' ? 'Run this in a terminal.' : client === 'json' ? 'Paste into the MCP settings file of Cursor, Windsurf or VS Code.' : 'Paste into claude_desktop_config.json, then restart Claude Desktop.'}</small>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
