import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, Bookmark, MapPin } from 'lucide-react';
import { cardMotion } from './shell';

// One role card for every page, so a contract role, a full-time role and a
// startup role look and behave the same. A role first seen or posted in the
// last day carries a NEW! badge.

export const NEW_WINDOW_MS = 24 * 3_600_000;
export function isNewRole(iso: string | null | undefined, now = Date.now()): boolean {
  return !!iso && now - Date.parse(iso) < NEW_WINDOW_MS;
}

export function ago(iso: string | null): string {
  if (!iso) return 'Not checked yet';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  return minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / 1440)}d ago`;
}

const TINTS = [['#2f5d50', '#e7f1ec'], ['#3b4f7a', '#e9edf7'], ['#7a4b2f', '#f5ece4'], ['#5b3f78', '#efe9f6'], ['#2f6a78', '#e5f2f4'], ['#6b5b2a', '#f4f0e0']];
/** Initials on a soft tint chosen from the name, for companies without a set mark. */
export function InitialMark({ name }: { name: string }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [color, bg] = TINTS[h % TINTS.length];
  const text = name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
  return <span className="company-mark" style={{ color, background: bg }} aria-hidden="true">{text}</span>;
}

export interface RoleTag { label: string; icon?: ReactNode; remote?: boolean; title?: string; className?: string }
export interface RoleCardProps {
  index?: number;
  title: string;
  company: string;
  source?: string | null;
  mark?: ReactNode;
  subtitle?: string | null;
  location?: string | null;
  tags?: RoleTag[];
  pay?: string | null;
  postedAt?: string | null;
  /** Shown when there is no posting date. */
  seenAt?: string | null;
  href?: string;
  onOpen?: () => void;
  saved?: boolean;
  onSave?: () => void;
}

export function RoleCard({ index = 0, title, company, source, mark, subtitle, location, tags = [], pay, postedAt, seenAt, href, onOpen, saved, onSave }: RoleCardProps) {
  const fresh = isNewRole(postedAt ?? seenAt);
  const open = () => { if (onOpen) onOpen(); else if (href) window.open(href, '_blank', 'noopener,noreferrer'); };
  const label = `View ${title} at ${company}`;
  return (
    <motion.article {...cardMotion(index)} className="job-card" onClick={e => { if (!(e.target as HTMLElement).closest('button,a')) open(); }}>
      <div className="job-card-top">
        <div className="company">{mark ?? <InitialMark name={company} />}<div><strong>{company}</strong>{source && <span>{source}</span>}</div></div>
        <div className="job-card-flags">
          {fresh && <b className="new-badge">NEW!</b>}
          {onSave && <button className={`save-button ${saved ? 'saved' : ''}`} aria-label={saved ? `Unsave ${title}` : `Save ${title}`} aria-pressed={saved} onClick={onSave}><Bookmark size={19} fill={saved ? 'currentColor' : 'none'} /></button>}
        </div>
      </div>
      <div className="job-card-main">
        <h3><button onClick={open}>{title}</button></h3>
        {subtitle && <p className="plain-title">{subtitle}</p>}
        {location && <div className="job-location"><MapPin size={13} /><span>{location}</span></div>}
        {tags.length > 0 && <div className="job-tags">{tags.map(t => <span key={t.label} className={`tag ${t.remote ? 'remote' : ''} ${t.className ?? ''}`} title={t.title}>{t.icon}{t.label}</span>)}</div>}
      </div>
      <div className="job-card-bottom">
        <div><strong className={pay ? '' : 'no-pay'}>{pay || 'Pay not listed'}</strong><span>{postedAt ? `Posted ${ago(postedAt)}` : `Discovered ${ago(seenAt ?? null)}`}</span></div>
        {href && !onOpen
          ? <a className="view-pill" href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>View<ArrowUpRight size={13} /></a>
          : <button className="view-pill" onClick={open} aria-label={label}>View<ArrowUpRight size={13} /></button>}
      </div>
    </motion.article>
  );
}

/** A hidden card for visitors who are not signed in. It shows the company,
 * place, kind and time, and the server never sends its title or link. */
export function LockedCard({ index = 0, company, location, tags = [], pay, postedAt, widths }: { index?: number; company?: string; location?: string | null; tags?: string[]; pay?: string | null; postedAt?: string | null; widths: [number, number, number] }) {
  // Cards past the first locked row arrive as nothing but a count, so they are
  // drawn from placeholders alone.
  if (!company) return (
    <motion.article {...cardMotion(index)} className="job-card locked-card" aria-label="A hidden role">
      <div className="job-card-top"><div className="company"><span className="redacted mark" /><div><span className="redacted thin" style={{ width: widths[0] }} /><span className="redacted thin" style={{ width: widths[0] * 0.6 }} /></div></div></div>
      <div className="job-card-main">
        <span className="redacted title" style={{ width: `${widths[1]}%` }} />
        <span className="redacted title" style={{ width: `${Math.max(widths[2], 30)}%` }} />
        <span className="redacted thin" style={{ width: widths[0] * 0.8 }} />
      </div>
      <div className="job-card-bottom"><div><span className="redacted thin" style={{ width: 88 }} /><span className="redacted thin" style={{ width: 64 }} /></div><span className="view-pill is-locked">View</span></div>
    </motion.article>
  );
  return (
    <motion.article {...cardMotion(index)} className="job-card locked-card" aria-label={`A hidden role at ${company}`}>
      <div className="job-card-top">
        <div className="company"><InitialMark name={company} /><div><strong>{company}</strong><span className="redacted thin" style={{ width: widths[0] * 0.6 }} /></div></div>
        {isNewRole(postedAt) && <b className="new-badge">NEW!</b>}
      </div>
      <div className="job-card-main">
        <span className="redacted title" style={{ width: `${widths[1]}%` }} />
        <span className="redacted title" style={{ width: `${Math.max(widths[2], 30)}%` }} />
        {location && <div className="job-location"><MapPin size={13} /><span>{location}</span></div>}
        {tags.length > 0 && <div className="job-tags">{tags.map(t => <span key={t} className="tag">{t}</span>)}</div>}
      </div>
      <div className="job-card-bottom"><div><strong className={pay ? '' : 'no-pay'}>{pay || 'Pay not listed'}</strong><span>{postedAt ? `Posted ${ago(postedAt)}` : ''}</span></div><span className="view-pill is-locked">View</span></div>
    </motion.article>
  );
}
