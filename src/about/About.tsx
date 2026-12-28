import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, GitFork, GraduationCap, KeyRound, Mail, MapPin, Shield, Star, Trash2 } from 'lucide-react';
import { GlassButton } from '../components/liquid-glass';
import { SPRING, navigate, usePath, useTitle } from '../shell';
import './about.css';

// The Privacy and Contact pages, linked from the foot of the sidebar.
export default function About() {
  const path = usePath();
  return path.startsWith('/contact') ? <Contact /> : <Privacy />;
}

function Card({ index, icon, title, children }: { index: number; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <motion.section className="about-card" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: Math.min(index, 8) * 0.04 }}>
      <h2><span className="about-icon">{icon}</span>{title}</h2>
      {children}
    </motion.section>
  );
}

function Privacy() {
  useTitle('Privacy');
  return (
    <main className="main-content about-page">
      <section className="hero"><h1>Privacy</h1><p>Nautilus keeps as little about you as it can, and this page lists every piece of it.</p></section>
      <div className="about-grid">
        <Card index={0} icon={<Shield size={16} />} title="What Nautilus keeps">
          <ul>
            <li>A fingerprint of your email, made with a secret key, so you can sign in again. It cannot be turned back into your email.</li>
            <li>A salted scrypt hash of your password, which is never stored in the form you typed it.</li>
            <li>A plain count of visits for each day, with nothing about who made them.</li>
          </ul>
        </Card>
        <Card index={1} icon={<Shield size={16} />} title="What Nautilus never keeps">
          <ul>
            <li>Your name, which is checked when you sign up and then thrown away.</li>
            <li>Your email address itself, which is also why there is no password reset by email.</li>
            <li>Your IP address, apart from a short fingerprint that slows down password guessing and expires within an hour.</li>
          </ul>
        </Card>
        <Card index={2} icon={<KeyRound size={16} />} title="Signing in and connection keys">
          <p>Your session lives in a secure cookie that scripts on the page cannot read. It lasts thirty days and stays in your own browser.</p>
          <p>A connection key for your AI agent belongs to your account, and it stops working as soon as the account is deleted.</p>
        </Card>
        <Card index={3} icon={<Shield size={16} />} title="Roles, sources and analytics">
          <p>Roles are shown in full only to people who are signed in, and the server sends nothing more to anyone else.</p>
          <p>A link you add as a source is checked and, when it passes, joins the public list of sources with nothing that points back to you.</p>
          <p>Page views are also counted by Vercel Web Analytics, which works without cookies and does not identify you.</p>
        </Card>
        <Card index={4} icon={<Trash2 size={16} />} title="Deleting your account">
          <p>You can delete your account at any time, and both stored values are removed at once.</p>
          <div className="about-actions">
            <GlassButton size="sm" onClick={() => void navigate('/account')}>Open your account</GlassButton>
            <GlassButton size="sm" onClick={() => void navigate('/contact')}>Ask a question</GlassButton>
          </div>
        </Card>
      </div>
    </main>
  );
}

const REPO = 'rohitDurbha/contract-atlas';
function Contact() {
  useTitle('Contact');
  const [repo, setRepo] = useState<{ stars: number; forks: number } | null>(null);
  useEffect(() => {
    fetch(`https://api.github.com/repos/${REPO}`, { credentials: 'omit' }).then(r => (r.ok ? r.json() : null)).then(d => { if (d) setRepo({ stars: d.stargazers_count, forks: d.forks_count }); }).catch(() => undefined);
  }, []);
  return (
    <main className="main-content about-page">
      <section className="hero"><h1>Contact</h1><p>Questions, ideas or a source that will not add, I would love to hear about any of them.</p></section>
      <div className="about-grid contact-grid">
        <motion.section className="about-card contact-card" initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING}>
          <div className="contact-portrait"><img src="/me/rohit-durbha.webp" alt="Rohit Durbha" width={132} height={132} /></div>
          <div className="contact-text">
            <h2 className="contact-name">Rohit Durbha</h2>
            <p className="contact-line"><GraduationCap size={15} />MS in Data Science, San José State University</p>
            <p className="contact-line"><MapPin size={15} />San Jose, California</p>
            <p className="contact-about">I built Nautilus and run it on my own, so that contract, full-time and startup roles sit together in one place that anyone can use for free.</p>
            <div className="contact-pills">
              <a className="glass-pill" href="mailto:rohitdurbha@gmail.com"><Mail size={14} />rohitdurbha@gmail.com</a>
              <a className="glass-pill" href="https://www.linkedin.com/in/rohit-durbha" target="_blank" rel="noopener noreferrer"><span className="in-mark" aria-hidden="true">in</span>LinkedIn<ArrowUpRight size={12} /></a>
            </div>
          </div>
        </motion.section>
        <Card index={1} icon={<Star size={16} />} title="Nautilus on GitHub">
          <p className="repo-name">{REPO}</p>
          <p>The code behind this site, from the job collectors to the glass interface, is open for anyone to read, star or fork.</p>
          <div className="contact-pills">
            <a className="glass-pill" href={`https://github.com/${REPO}`} target="_blank" rel="noopener noreferrer"><Star size={14} />Star{repo && <b>{repo.stars.toLocaleString()}</b>}</a>
            <a className="glass-pill" href={`https://github.com/${REPO}/fork`} target="_blank" rel="noopener noreferrer"><GitFork size={14} />Fork{repo && <b>{repo.forks.toLocaleString()}</b>}</a>
            <a className="glass-pill" href={`https://github.com/${REPO}`} target="_blank" rel="noopener noreferrer">Open the repository<ArrowUpRight size={12} /></a>
          </div>
        </Card>
      </div>
    </main>
  );
}
