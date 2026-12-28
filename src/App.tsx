import {countryOptions} from './countryLabel';
import {payText} from './payLabel';
import { descriptionBlocks } from './description';
import { feedScopeText, plainTitle, seniorityLabel } from './roleLabels';
import { DESCRIBE_MAX_CHARS, SEARCH_PLACEHOLDER, applySearch, matchLabel, searchStatus, type SearchMode } from './searchMode';
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import ResumeMatch from './ResumeMatch';
import AddSource from './AddSource';
// The trends page carries the chart library, so it loads only when opened.
const Trends=lazy(()=>import('./Trends'));
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PanelLeftClose, PanelLeftOpen, ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Compass, ExternalLink, Globe2, LayoutGrid, List, MapPin, Menu, Radio, RefreshCw, Search, SlidersHorizontal, MessageSquareText, SquareArrowOutUpRight, Timer, TrendingUp, Wifi, X, Zap, FileText, BriefcaseBusiness, Activity, Rocket } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { NAVIGATE, NavSlot, SPRING, cardMotion, useMedia, useStoredFlag, useTitle } from './shell';
import { GlassButton, GlassTabs } from './components/liquid-glass';
import type { Feed, Job, Overview, Source, Run } from './types';
import { ALL_PROVIDERS, coverageNotice, directorySummary, filterSources, readableSourcesNote, sourceBadge } from './sourceLabels';

async function api<T>(path:string,options?:RequestInit):Promise<T> {
  const r=await fetch(path,options);
  const d=await r.json().catch(()=>{throw new Error(`The service could not complete this request (HTTP ${r.status}). Please try again.`);}) as T & {error?:string};
  if(!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
function ago(iso:string|null):string {
  if(!iso) return 'Not checked yet';
  const minutes=Math.max(0,Math.floor((Date.now()-new Date(iso).getTime())/60_000));
  return minutes<1?'Just now':minutes<60?`${minutes}m ago`:minutes<1440?`${Math.floor(minutes/60)}h ago`:`${Math.floor(minutes/1440)}d ago`;
}
function localDate(iso:string|null):string {return iso?new Date(iso).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'Not available';}
const BRAND:Record<string,{text:string;color:string;bg:string}>={meta:{text:'∞',color:'#0866ff',bg:'#e8f1fd'},microsoft:{text:'M',color:'#6d5bc6',bg:'#f1ecfa'},airbnb:{text:'A',color:'#e64e63',bg:'#fff0f0'},boeing:{text:'B',color:'#174aa5',bg:'#eef3fb'},jnj:{text:'J&J',color:'#c42625',bg:'#fff0f0'},astrazeneca:{text:'AZ',color:'#a58a17',bg:'#faf5e7'},farmers:{text:'F',color:'#34587e',bg:'#ecf0f6'},johndeere:{text:'JD',color:'#358e35',bg:'#ecf4e8'},nikeinc:{text:'N',color:'#151515',bg:'#f0f0ee'},pinterest:{text:'P',color:'#cb2540',bg:'#fff0f2'},coinbase:{text:'C',color:'#1652f0',bg:'#edf2ff'},abbott:{text:'a',color:'#156898',bg:'#eaf5fc'},solidigm:{text:'S',color:'#64439c',bg:'#f4eefa'}};
function CompanyMark({id,company,size='normal'}:{id:string;company:string;size?:string}) {const b=BRAND[id] || {text:company.split(' ').map(w=>w[0]).slice(0,2).join(''),color:'#436458',bg:'#eef3ef'};return <span className={`company-mark ${size}`} style={{color:b.color,background:b.bg}} aria-hidden="true">{b.text}</span>;}
function Logo(){return <div className="brand"><span className="brand-icon"><svg width="28" height="28" viewBox="0 0 64 64" fill="none"><path d="M17 44 32 14l15 30M24 32h16" stroke="currentColor" strokeWidth="5" strokeLinejoin="round"/><circle cx="45" cy="47" r="5" fill="currentColor"/></svg></span><span>job<span className="brand-line">atlas<span className="brand-dot">.</span></span></span></div>;}
function useStoredIds(){const [ids,setIds]=useState<string[]>(()=>{try {const v=JSON.parse(localStorage.getItem('atlas-saved')||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'):[];}catch{return [];}});return [ids,(id:string)=>setIds(current=>{const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];localStorage.setItem('atlas-saved',JSON.stringify(next));return next;})] as const;}

export default function App(){
  const qc=useQueryClient();
  const searchRef=useRef<HTMLInputElement>(null);
  const [pageView,setPageView]=useState<'explore'|'saved'|'resume'|'trends'|'sources'|'activity'>(initialView());
  useTitle(({saved:'Saved roles',resume:'Match my resume',trends:'Market trends',sources:'Source directory',activity:'Refresh activity'} as Record<string,string|undefined>)[pageView]);
  const isMobile=useMedia('(max-width:900px)');
  // Both panels remember their state on this device. Hiding the filters only
  // hides the panel, so every filter that is set keeps applying.
  const [collapsed,setCollapsed]=useStoredFlag('atlas-sidebar-collapsed',false);
  const [filtersShown,setFiltersShown]=useStoredFlag('atlas-filters-shown',true);
  const slim=collapsed&&!isMobile;
  const [saved,toggleSaved]=useStoredIds();
  // A shared or refreshed link restores its search, so q and location live in the URL.
  const startParams=typeof window!=='undefined'?new URLSearchParams(window.location.search):new URLSearchParams();
  const [q,setQ]=useState(startParams.get('q')||''),[location,setLocation]=useState(startParams.get('location')||''),[search,setSearch]=useState(startParams.get('q')||''),[searchLocation,setSearchLocation]=useState(startParams.get('location')||'');
  const [mode,setMode]=useState<SearchMode>('keyword'),[searchMode,setSearchMode]=useState<SearchMode>('keyword');
  const [category,setCategory]=useState(''),[companies,setCompanies]=useState<string[]>([]),[modes,setModes]=useState<string[]>([]),[country,setCountry]=useState(''),[freshness,setFreshness]=useState(''),[onlyPay,setOnlyPay]=useState(false);
  const [sort,setSort]=useState('newest'),[page,setPage]=useState(1),[layout,setLayout]=useState<'grid'|'list'>('grid');
  const [selected,setSelected]=useState<Job|null>(null),[menu,setMenu]=useState(false),[filterOpen,setFilterOpen]=useState(false),[info,setInfo]=useState(false);
  const [refreshing,setRefreshing]=useState(false),[notice,setNotice]=useState(''),[sourceQuery,setSourceQuery]=useState(''),[provider,setProvider]=useState(ALL_PROVIDERS),[showEmpty,setShowEmpty]=useState(true);
  const overview=useQuery({queryKey:['overview'],queryFn:()=>api<Overview>('/api/overview'),refetchInterval:60_000});
  const sources=useQuery({queryKey:['sources'],queryFn:()=>api<Source[]>('/api/sources'),refetchInterval:60_000});
  const keyword=searchMode==='keyword'&&!!search.trim();
  // A keyword search sorts by best match until another order is picked.
  const sortBy=keyword&&sort==='newest'?'relevance':!keyword&&sort==='relevance'?'newest':sort;
  const params=new URLSearchParams({page:String(page),sort:sortBy});
  applySearch(params,searchMode,search);if(searchLocation)params.set('location',searchLocation);if(category)params.set('category',category);if(country)params.set('country',country);if(freshness)params.set('freshness',freshness);if(onlyPay)params.set('pay','yes');companies.forEach(c=>params.append('company',c));modes.forEach(m=>params.append('mode',m));
  if(pageView==='saved') {if(saved.length)saved.forEach(id=>params.append('id',id));else params.append('id','__empty_saved__');}
  const feed=useQuery({queryKey:['jobs',params.toString(),pageView],queryFn:()=>api<Feed>(`/api/jobs?${params}`),enabled:pageView==='explore'||pageView==='saved',placeholderData:previous=>previous,refetchInterval:60_000});
  const status=searchStatus(searchMode,search,feed.data?.search);
  const ranked=status?.tone==='semantic';
  const runs=useQuery({queryKey:['runs'],queryFn:()=>api<(Run & {processed:number})[]>('/api/runs'),enabled:pageView==='activity',refetchInterval:refreshing?3000:60_000});
  useEffect(()=>{setPage(1);},[search,searchLocation,category,companies,modes,country,freshness,onlyPay,sort,pageView]);
  useEffect(()=>{const focusSearch=(event:KeyboardEvent)=>{const tag=(event.target as HTMLElement)?.tagName;if(event.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(tag)){event.preventDefault();searchRef.current?.focus();}};window.addEventListener('keydown',focusSearch);return()=>window.removeEventListener('keydown',focusSearch);},[]);
  useEffect(()=>{if(!notice)return;const timeout=setTimeout(()=>setNotice(''),6500);return()=>clearTimeout(timeout);},[notice]);
  useEffect(()=>{const id=new URLSearchParams(window.location.search).get('job');if(id)api<Job>(`/api/jobs/${encodeURIComponent(id)}`).then(setSelected).catch(()=>{});},[]);
  const stats=overview.data;
  const allSources=sources.data || [];
  const coverageText=coverageNotice(stats);
  const summary=directorySummary(allSources);
  const shownSources=filterSources(allSources,{query:sourceQuery,provider,showEmpty});
  const lastChecked=allSources.map(s=>s.lastCheckedAt).filter((x):x is string=>!!x).sort().at(-1)||null;
  const activeFilters=companies.length+modes.length+Number(!!category)+Number(!!country)+Number(!!freshness)+Number(onlyPay)+Number(!!search)+Number(!!searchLocation);
  const clear=()=>{setCompanies([]);setModes([]);setCategory('');setCountry('');setFreshness('');setOnlyPay(false);setSearch('');setQ('');setSearchLocation('');setLocation('');};
  const changeView=(view:typeof pageView)=>{setPageView(view);setMenu(false);clear();const u=new URL(window.location.href);u.pathname=VIEW_PATH[view];u.search='';history.pushState(null,'',u);};
  useEffect(()=>{const back=()=>setPageView(initialView());window.addEventListener('popstate',back);window.addEventListener(NAVIGATE,back);return()=>{window.removeEventListener('popstate',back);window.removeEventListener(NAVIGATE,back);};},[]);
  useEffect(()=>{const u=new URL(window.location.href);search?u.searchParams.set('q',search):u.searchParams.delete('q');searchLocation?u.searchParams.set('location',searchLocation):u.searchParams.delete('location');history.replaceState(null,'',u);},[search,searchLocation]);
  async function refreshRoles(){
    if(refreshing)return;
    setRefreshing(true);
    // Collection runs in GitHub Actions, so the button reloads the published snapshot.
    try {
      await qc.invalidateQueries();
      setNotice('Feed reloaded. Check source timestamps for collection freshness.');
    } catch {setNotice('The feed could not be reloaded. Try again shortly.');}
    finally{setRefreshing(false);}
  }
  function openJob(job:Job){setSelected(job);const u=new URL(window.location.href);u.searchParams.set('job',job.id);history.replaceState(null,'',u);}
  function closeJob(){setSelected(null);const u=new URL(window.location.href);u.searchParams.delete('job');history.replaceState(null,'',u);}
  function save(job:Job){toggleSaved(job.id);setNotice(saved.includes(job.id)?'Role removed from your saved list.':'Role saved. Find it in Saved roles.');}
  const chips=['','Engineering & IT','Data & Analytics','Design & Creative','Product & Operations'];

  const side=(view:typeof pageView,icon:ReactNode,label:string,extra?:ReactNode,small=false)=><button key={view} className={`${small?'side-small':'nav-item'} ${pageView===view?'active':''}`} data-tip={slim?label:undefined} aria-current={pageView===view?'page':undefined} onClick={()=>changeView(view)}>{pageView===view&&!small&&<motion.span layoutId="side-pill" className="side-pill" transition={SPRING}/>}{icon}<span className="nav-label">{label}</span>{extra}</button>;
  return <div className={`app-shell ${slim?'sidebar-slim':''}`}>
    <NavSlot side="leading"><button className="mobile-menu icon-button" aria-label="Open navigation" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Menu size={20}/></button></NavSlot>
    <div className="shell-body">
    {menu&&<div className="mobile-backdrop" onClick={()=>setMenu(false)}/>}
    <motion.aside className={`sidebar ${menu?'open':''} ${slim?'slim':''}`} initial={false} animate={isMobile?undefined:{width:slim?56:196}} transition={SPRING}>
      <button className="side-small sidebar-toggle" onClick={()=>setCollapsed(c=>!c)} aria-expanded={!slim} aria-label={slim?'Expand the sidebar':'Collapse the sidebar'} data-tip={slim?'Expand':undefined}>{slim?<PanelLeftOpen size={16}/>:<PanelLeftClose size={16}/>}<span className="nav-label">Collapse</span></button>
      <nav aria-label="Your tools">
        {side('saved',<Bookmark size={18}/>,'Saved roles',saved.length>0?<span className="nav-count">{saved.length}</span>:null)}
        {side('resume',<FileText size={18}/>,'Match my resume')}
        {side('trends',<TrendingUp size={18}/>,'Market trends')}
      </nav>
      <div className="sidebar-bottom">
        {side('sources',<Globe2 size={15}/>,'Source directory',undefined,true)}
        {side('activity',<Activity size={15}/>,'Refresh activity',undefined,true)}
        <button className="side-small" disabled={refreshing} onClick={refreshRoles} data-tip={slim?'Reload feed':undefined}><RefreshCw size={15} className={refreshing?'spin':''}/><span className="nav-label">{refreshing?'Loading feed…':'Reload feed'}</span></button>
        <button className="side-small" onClick={()=>setInfo(true)} data-tip={slim?'How Nautilus works':undefined}><CircleHelp size={15}/><span className="nav-label">How Nautilus works</span></button>
        <p className="side-note nav-label"><span className={stats?.scheduleEnabled?'live-dot':'neutral-dot'}/>Checked {ago(lastChecked)}</p>
      </div>
    </motion.aside>
    <main>
      <div className="main-content">
        {(pageView==='explore'||pageView==='saved')&&<>
          <section className="hero">
            <h1>{pageView==='saved'?'Saved roles':'Contract roles'}</h1><p>{pageView==='saved'?'Your shortlist stays here on this device.':feedScopeText()}</p>
          </section>
          <section className="status-bar" aria-label="Job feed status"><span className="stat"><b>{stats?stats.totalJobs.toLocaleString():'—'}</b>open roles</span><span className="stat"><b>{stats?stats.newToday.toLocaleString():'—'}</b>new in 24h</span><span className="stat" title={readableSourcesNote(stats)}><b>{stats?stats.healthySources:'—'}</b>readable sources</span><span className="stat"><span className={stats?.scheduleEnabled?'live-dot':'neutral-dot'}/>Checked {ago(lastChecked)}{stats?.nextRefreshAt?`, next at ${new Date(stats.nextRefreshAt).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}`:''}</span>{coverageText&&<button type="button" className="coverage-chip" title={coverageText} onClick={()=>changeView('sources')}><Globe2 size={13}/>Coverage incomplete<ArrowUpRight size={12}/></button>}</section>
          <div className="search-mode"><GlassTabs<'keyword'|'describe'> size="sm" aria-label="Search mode" value={mode} onValueChange={setMode} options={[{value:'keyword',label:'Keywords',icon:<Search size={13}/>},{value:'describe',label:'Describe the role',icon:<MessageSquareText size={13}/>}]}/></div>
          <form className="search-bar" onSubmit={e=>{e.preventDefault();setSearch(q);setSearchMode(mode);setSearchLocation(location);setPage(1);}}><label className="keyword-input">{mode==='describe'?<MessageSquareText size={18}/>:<Search size={18}/>}<input ref={searchRef} aria-keyshortcuts="/" value={q} onChange={e=>setQ(e.target.value)} maxLength={mode==='describe'?DESCRIBE_MAX_CHARS:undefined} placeholder={SEARCH_PLACEHOLDER[mode]} aria-label={mode==='describe'?'Describe the role you want':'Search job title, skill, or company'}/><kbd>/</kbd></label><label className="location-input"><MapPin size={18}/><input value={location} onChange={e=>setLocation(e.target.value)} placeholder="City, state, or country" aria-label="Search location"/></label><button className="search-button" type="submit">Find my next role<ArrowRight size={17}/></button></form>
          <div className="category-chips" aria-label="Role category"><span>Category</span>{chips.map(c=><button key={c} aria-pressed={category===c} className={category===c?'chip selected':'chip'} onClick={()=>setCategory(c)}>{category===c&&<motion.span layoutId="chip-pill" className="chip-pill" transition={SPRING}/>}<span className="chip-label">{c||'All roles'}</span></button>)}<select value={chips.includes(category)?'':category} onChange={e=>setCategory(e.target.value)} aria-label="More role categories"><option value="">More categories</option>{(feed.data?.facets.categories||[]).filter(c=>!chips.includes(c.name)).map(c=><option key={c.name}>{c.name}</option>)}</select></div>
          <div className={`feed-layout ${filtersShown||isMobile?'':'filters-hidden'}`}>
            <AnimatePresence initial={false} mode="popLayout">{(filtersShown||isMobile)&&<motion.aside key="filters" layout="position" className={`filters ${filterOpen?'filters-open':''}`} initial={{opacity:0,x:-24}} animate={{opacity:1,x:0}} exit={{opacity:0,x:-24,transition:{duration:.16}}} transition={SPRING}><div className="filter-heading"><h2>Filters{activeFilters>0&&<span>{activeFilters}</span>}</h2><button onClick={clear}>Reset</button></div><FilterSection title="Work and pay"><div className="pill-options">{['Remote','Hybrid','On-site','Unspecified'].map(m=><button type="button" key={m} className={`pill-toggle ${modes.includes(m)?'on':''}`} aria-pressed={modes.includes(m)} onClick={()=>setModes(v=>v.includes(m)?v.filter(x=>x!==m):[...v,m])}>{m==='Unspecified'?'Not specified':m}</button>)}<button type="button" className={`pill-toggle ${onlyPay?'on':''}`} aria-pressed={onlyPay} onClick={()=>setOnlyPay(v=>!v)}>Pay listed</button></div></FilterSection><FilterSection title="When and where"><div className="select-pair"><select className="filter-select" value={freshness} onChange={e=>setFreshness(e.target.value)} aria-label="Posted within">{[['','Past month'],['24h','Last 24 hours'],['7d','Last 7 days'],['30d','Last 30 days']].map(([v,label])=><option key={v} value={v}>{label}</option>)}</select><select className="filter-select" value={country} onChange={e=>setCountry(e.target.value)} aria-label="Filter by country"><option value="">All countries</option>{countryOptions(feed.data?.facets.countries??[]).map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select></div></FilterSection><FilterSection title="Company"><CompanyFilter options={feed.data?.facets.companies||[]} selected={companies} onToggle={name=>setCompanies(v=>v.includes(name)?v.filter(x=>x!==name):[...v,name])}/></FilterSection></motion.aside>}</AnimatePresence>
            <motion.section layout="position" transition={SPRING} className="results"><div className="results-toolbar"><div className="results-title"><GlassButton size="sm" className="filters-toggle" iconPosition="start" icon={<SlidersHorizontal size={14}/>} aria-expanded={isMobile?filterOpen:filtersShown} onClick={()=>isMobile?setFilterOpen(v=>!v):setFiltersShown(v=>!v)}>{(isMobile?filterOpen:filtersShown)?'Hide filters':'Filters'}{activeFilters>0&&<span className="filters-count">{activeFilters}</span>}</GlassButton><h2>{pageView==='saved'?'Saved roles':'Open roles'}<span>{feed.data ? feed.data.total.toLocaleString() : '…'}</span></h2></div><div className="result-controls"><label className="sort-select">Sort by <select value={ranked?'closest':sortBy} disabled={ranked} onChange={e=>setSort(e.target.value==='relevance'?'newest':e.target.value)} aria-label="Sort roles">{ranked&&<option value="closest">Closest match</option>}{keyword&&!ranked&&<option value="relevance">Best match</option>}<option value="newest">Newest posted</option><option value="discovered">Recently discovered</option><option value="company">Company name</option><option value="pay">Highest USD / hr</option></select><ChevronDown size={13}/></label><GlassTabs<'grid'|'list'> size="sm" aria-label="Layout" value={layout as 'grid'|'list'} onValueChange={v=>setLayout(v)} options={[{value:'grid',label:'',icon:<LayoutGrid size={14}/>,'aria-label':'Grid view'},{value:'list',label:'',icon:<List size={15}/>,'aria-label':'List view'}]}/></div></div>
            {activeFilters>0&&<div className="active-filters">{search&&<button onClick={()=>{setSearch('');setQ('');}}>{search}<X size={12}/></button>}{category&&<button onClick={()=>setCategory('')}>{category}<X size={12}/></button>}{modes.map(m=><button key={m} onClick={()=>setModes(v=>v.filter(x=>x!==m))}>{m}<X size={12}/></button>)}{companies.map(c=><button key={c} onClick={()=>setCompanies(v=>v.filter(x=>x!==c))}>{c}<X size={12}/></button>)}{country&&<button onClick={()=>setCountry('')}>{country}<X size={12}/></button>}{freshness&&<button onClick={()=>setFreshness('')}>{({'24h':'Last 24 hours','7d':'Last 7 days','30d':'Last 30 days'} as Record<string,string>)[freshness]??freshness}<X size={12}/></button>}{onlyPay&&<button onClick={()=>setOnlyPay(false)}>Pay listed<X size={12}/></button>}{searchLocation&&<button onClick={()=>{setSearchLocation('');setLocation('');}}>{searchLocation}<X size={12}/></button>}<button className="clear-all" onClick={clear}>Clear all filters</button></div>}
            {status&&<p className={`search-status ${status.tone}`} role="status">{status.tone==='semantic'?null:<CircleHelp size={14}/>}{status.text}</p>}
            {feed.isError?<Empty icon={<Wifi size={30}/>} title="The feed needs a moment." text={(feed.error as Error).message} action="Try again" onAction={()=>feed.refetch()}/>:feed.isPending?<div className={`job-grid ${layout==='list'?'list-view':''}`}>{Array.from({length:6},(_,i)=><div key={i} className="skeleton-card" aria-hidden="true"><div/><div/><div/></div>)}</div>:!feed.data?.jobs.length?<Empty icon={pageView==='saved'?<Bookmark size={30}/>:<Search size={30}/>} title={pageView==='saved'?'A little space for your next move.':'Let’s widen the search.'} text={pageView==='saved'?'Tap the bookmark on any role to keep it here.':coverageText?'No indexed roles match these filters. Some source feeds are incomplete or unavailable; the original portals may have matching roles.':'No indexed roles match these filters. Try a different search or explore the original sources.'} action={pageView==='saved'?'Explore roles':'Reset filters'} onAction={pageView==='saved'?()=>changeView('explore'):clear}/>:<div className={`job-grid ${layout==='list'?'list-view':''} ${feed.isFetching?'updating':''}`}>{feed.data.jobs.map((job,i)=><JobCard key={job.id} index={i} job={job} saved={saved.includes(job.id)} onSave={()=>save(job)} onOpen={()=>openJob(job)}/>)}</div>}
            {feed.data&&feed.data.pages>1&&<div className="pagination"><span>Page {feed.data.page} of {feed.data.pages} · {feed.data.total} opportunities</span><div><button disabled={page<=1} onClick={()=>setPage(p=>p-1)} aria-label="Previous page"><ChevronLeft size={16}/></button>{Array.from({length:Math.min(5,feed.data.pages)},(_,i)=>i+1).map(p=><button key={p} className={page===p?'current':''} onClick={()=>setPage(p)}>{p}</button>)}<button disabled={page>=feed.data.pages} onClick={()=>setPage(p=>p+1)} aria-label="Next page"><ChevronRight size={16}/></button></div></div>}
            <p className="feed-footnote">Public listings from original sources. Coverage varies by source.</p></motion.section>
          </div>
        </>}
        {pageView==='resume'&&<>
          <PageHeading eyebrow="PRIVATE BY DESIGN" title="See where your resume fits." text="Drop your resume and every current role is ranked by how closely it matches, right here in your browser."/>
          <ResumeMatch renderJob={job=><JobCard job={job} saved={saved.includes(job.id)} onSave={()=>save(job)} onOpen={()=>openJob(job)}/>}/>
        </>}
        {pageView==='trends'&&<>
          <PageHeading eyebrow="READ THE MARKET" title="Where contract demand is heading." text="Posting volume, the skills employers ask for and the hourly rates they list, drawn from the same roles you can browse."/>
          <Suspense fallback={<p className="trends-message" role="status">Loading market trends…</p>}><Trends/></Suspense>
        </>}
        {pageView==='sources'&&<>
          <PageHeading eyebrow="SOURCE DIRECTORY" title="Good work starts at the source." text="Company talent communities, together at last. See what’s connected and jump straight to any original portal."/>
          <div className="source-summary"><div><strong>{summary.total}</strong><span>Company communities</span></div><div><strong>{summary.complete}</strong><span>Complete feeds</span></div><div><strong>{summary.empty}</strong><span>No open roles</span></div><div><strong>{summary.providers}</strong><span>Provider families</span></div><div><strong>{summary.restricted}</strong><span>Access restricted</span></div></div>
          <AddSource/>
          <div className="directory-toolbar"><label><Search size={18}/><input placeholder="Find a company or provider" aria-label="Find a source" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/></label><select value={provider} onChange={e=>setProvider(e.target.value)} aria-label="Filter source provider"><option>{ALL_PROVIDERS}</option>{[...new Set(allSources.map(s=>s.provider))].sort().map(p=><option key={p}>{p}</option>)}</select>{summary.empty>0&&<button type="button" className={showEmpty?'empty-toggle':'empty-toggle active'} aria-pressed={!showEmpty} onClick={()=>setShowEmpty(!showEmpty)}>{showEmpty?`Hide ${summary.empty} with no open roles`:`Show ${summary.empty} with no open roles`}</button>}</div>
          <div className="source-grid">{sources.isPending&&Array.from({length:6},(_,i)=><div key={i} className="skeleton-card source-skeleton" aria-hidden="true"><div/><div/><div/></div>)}{shownSources.map(s=><div className="source-card" key={s.id}><div className="source-card-top"><CompanyMark id={s.id} company={s.company}/><span className={`status-badge ${sourceBadge(s).className}`}><span/>{sourceBadge(s).label}</span></div><h2>{s.company}</h2><span className="provider-label">{s.provider} <span>·</span> {s.country}</span><p>{s.message || 'This portal is registered and awaiting its first collection.'}{s.advertisedCount!==null&&<span className="source-count-check">{s.fetchedCount ?? 0} collected / {s.advertisedCount} advertised by the feed</span>}</p><div className="source-card-footer"><div><strong>{s.jobCount}</strong> roles <span>·</span> {ago(s.lastCheckedAt)}</div><a href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.company} source`}><ArrowUpRight size={19}/></a></div></div>)}</div>
          {!sources.isPending&&!shownSources.length&&<Empty icon={<Search size={30}/>} title="No communities found." text={showEmpty?'Try another company name or provider.':'Try another company name or provider, or show sources with no open roles.'} action="Clear source filters" onAction={()=>{setSourceQuery('');setProvider(ALL_PROVIDERS);setShowEmpty(true);}}/>}
        </>}
        {pageView==='activity'&&<>
          <PageHeading eyebrow="YOUR ALWAYS-ON JOB RADAR" title="Fresh roles. Clear signals." text="Follow each collection run and see exactly when your sources were checked."/>
          <div className="activity-banner"><div><h2>{stats?.scheduleEnabled?'Two-hour source checks are scheduled.':'Your job radar is ready.'}</h2><p>{stats?.nextRefreshAt?`Next scheduled window: ${localDate(stats.nextRefreshAt)}. Source checks run automatically; start times can vary.`:'View source check times below to see how current the published feed is.'}</p></div><button onClick={refreshRoles} disabled={refreshing}><RefreshCw size={16} className={refreshing?'spin':''}/> Reload feed</button></div>
          <div className="run-table"><div className="table-heading"><h2>Refresh history</h2><span>Latest 20 runs</span></div>{runs.isPending?<div className="table-loading" aria-hidden="true">{Array.from({length:6},(_,i)=><div key={i}/>)}</div>:!runs.data?.length?<Empty icon={<Clock3 size={28}/>} title="No refresh runs yet." text="Every collection run will appear here with its results."/>:<div className="table-scroll"><table><thead><tr><th>Started</th><th>Outcome</th><th>Connected sources</th><th>New roles</th><th>Roles checked</th></tr></thead><tbody>{runs.data.map(r=><tr key={r.id}><td>{localDate(r.startedAt)}</td><td><span className={`status-badge ${r.status==='completed'?'healthy':r.status==='running'?'pending':'blocked'}`}><span/>{r.status==='partial'?'Partially completed':r.status[0].toUpperCase()+r.status.slice(1)}</span></td><td>{r.successCount} / {r.sourceCount}</td><td>{r.newCount}</td><td>{r.jobCount}</td></tr>)}</tbody></table></div>}</div>
        </>}
      </div>
    </main>
    </div>
    {notice&&<div className="toast" role="status"><Check size={18}/><span>{notice}</span><button aria-label="Dismiss message" onClick={()=>setNotice('')}><X size={15}/></button></div>}
    {selected&&<JobDetails job={selected} saved={saved.includes(selected.id)} onSave={()=>save(selected)} onClose={closeJob}/>}
    {info&&<InfoDialog onClose={()=>setInfo(false)}/>}
  </div>;
}
function Metric({value,label,sub}:{value:number|undefined;label:string;sub?:string}){return <div className="metric"><div><strong>{value===undefined?'—':value.toLocaleString()}</strong><span>{label}</span>{sub&&<small>{sub}</small>}</div></div>;}
function FilterSection({title,children}:{title:string;children:ReactNode}){return <div className="filter-section"><h3>{title}</h3>{children}</div>;}
// A short company list with a search field, so the panel stays compact.
function CompanyFilter({options,selected,onToggle}:{options:{name:string;count:number}[];selected:string[];onToggle:(name:string)=>void}){const [q,setQ]=useState('');const shown=options.filter(c=>selected.includes(c.name)||!q||c.name.toLowerCase().includes(q.toLowerCase()));if(!options.length)return <small>No connected listings yet.</small>;return <><input className="filter-find" value={q} onChange={e=>setQ(e.target.value)} placeholder={`Find among ${options.length} companies`} aria-label="Find a company"/><div className="filter-options company-options">{shown.map(c=><CheckFilter key={c.name} label={c.name} count={c.count} checked={selected.includes(c.name)} onChange={()=>onToggle(c.name)}/>)}</div></>;}
function CheckFilter({label,checked,onChange,count}:{label:string;checked:boolean;onChange:()=>void;count?:number}){return <label className="check-filter"><input type="checkbox" checked={checked} onChange={onChange}/><span>{label}</span>{count!==undefined&&<small>{count}</small>}</label>;}
function Empty({icon,title,text,action,onAction}:{icon:ReactNode;title:string;text:string;action?:string;onAction?:()=>void}){return <div className="empty"><span>{icon}</span><h3>{title}</h3><p>{text}</p>{action&&<button onClick={onAction}>{action}<ArrowRight size={15}/></button>}</div>;}
// Every page has its own path, so a refreshed or shared link reopens it.
const VIEW_PATH={explore:'/',saved:'/saved',resume:'/resume',trends:'/trends',sources:'/sources',activity:'/activity'} as const;
function initialView(){
  if(typeof window==='undefined')return 'explore' as const;
  const path=window.location.pathname.replace(/\/+$/,'')||'/';
  const hit=(Object.entries(VIEW_PATH) as [keyof typeof VIEW_PATH,string][]).find(([,p])=>p===path);
  return hit?hit[0]:'explore' as const;
}

function PageHeading({title,text}:{eyebrow?:string;title:string;text:string}){return <section className="page-heading"><h1>{title}</h1><p>{text}</p></section>;}
function JobCard({job,saved,onSave,onOpen,index=0}:{job:Job;saved:boolean;onSave:()=>void;onOpen:()=>void;index?:number}){
  const isNew=job.postedAt&&Date.now()-Date.parse(job.postedAt)<24*3_600_000;
  return <motion.article {...cardMotion(index)} className="job-card" onClick={e=>{if(!(e.target as HTMLElement).closest('button,a'))onOpen();}}><div className="job-card-top"><div className="company"><CompanyMark id={job.sourceId} company={job.company}/><div><strong>{job.company}</strong><span>{job.provider}</span></div></div><button className={`save-button ${saved?'saved':''}`} aria-label={saved?`Unsave ${job.title}`:`Save ${job.title}`} aria-pressed={saved} onClick={onSave}><Bookmark size={19} fill={saved?'currentColor':'none'}/></button></div><div className="job-card-main"><h3><button onClick={onOpen}>{job.title}</button></h3>{plainTitle(job)&&<p className="plain-title">{plainTitle(job)}</p>}<div className="job-location"><MapPin size={13}/><span>{job.location}</span></div><div className="job-tags"><span className={job.workMode==='Remote'?'tag remote':'tag'}>{job.workMode==='Remote'&&<Wifi size={11}/>} {job.workMode==='Unspecified'?'Workplace not specified':job.workMode}</span><span className="tag">{job.employmentType || 'Contract'}</span>{seniorityLabel(job)&&<span className="tag">{seniorityLabel(job)}</span>}{matchLabel(job.similarity)&&<span className="tag match" title={`Similarity ${job.similarity}`}>{matchLabel(job.similarity)}</span>}{job.duration&&<span className="tag"><Clock3 size={11}/>{job.duration}</span>}</div></div><div className="job-card-bottom"><div><strong className={!job.payMin&&!job.payMax?'no-pay':''}>{payText(job)}</strong><span>{isNew&&<b className="new-label">NEW</b>}{job.postedAt?`Posted ${ago(job.postedAt)}`:`Discovered ${ago(job.firstSeenAt)}`}</span></div><button className="details-button" onClick={onOpen} aria-label={`View ${job.title}`}>View role<ArrowUpRight size={15}/></button></div></motion.article>;
}
function JobDetails({job,saved,onSave,onClose}:{job:Job;saved:boolean;onSave:()=>void;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} className="job-dialog" onCancel={onClose} onClick={e=>{if(e.target===ref.current)onClose();}} aria-labelledby="job-dialog-title"><div className="dialog-top"><span>YOUR NEXT OPPORTUNITY</span><button className="icon-button" aria-label="Close role details" onClick={onClose}><X size={21}/></button></div><div className="dialog-scroll"><div className="detail-company"><CompanyMark id={job.sourceId} company={job.company} size="large"/><div><strong>{job.company}</strong><span>{job.provider}</span></div><button className={`save-button ${saved?'saved':''}`} aria-label={saved?'Unsave role':'Save role'} onClick={onSave}><Bookmark size={21} fill={saved?'currentColor':'none'}/></button></div><h2 id="job-dialog-title">{job.title}</h2>{plainTitle(job)&&<p className="plain-title">{plainTitle(job)}</p>}<div className="job-location"><MapPin size={15}/>{job.location}</div><div className="job-tags"><span className="tag">{job.workMode==='Unspecified'?'Workplace not specified':job.workMode}</span><span className="tag">{job.employmentType || 'Contract'}</span>{seniorityLabel(job)&&<span className="tag">{seniorityLabel(job)}</span>}<span className="tag">{job.category}</span></div><div className="detail-facts"><div><small>COMPENSATION</small><strong>{payText(job)}</strong></div><div><small>DURATION</small><strong>{job.duration || 'See original listing'}</strong></div></div><h3>About this opportunity</h3>{job.description?<div className="job-description">{descriptionBlocks(job.description).map((block,i)=>block.type==='heading'?<h4 key={i}>{block.text}</h4>:block.type==='list'?<ul key={i}>{block.items!.map((item,n)=><li key={n}>{item}</li>)}</ul>:<p key={i}>{block.text}</p>)}</div>:<p className="job-description">Full role details are available on the original talent community. Open the listing to see requirements, responsibilities, and application instructions.</p>}{job.skills.length>0&&<><h3>Skills mentioned</h3><div className="skills">{job.skills.map(s=><span key={s}>{s}</span>)}</div></>}<div className="listing-metadata"><div><span>Posted by source</span><strong>{localDate(job.postedAt)}</strong></div><div><span>First discovered</span><strong>{localDate(job.firstSeenAt)}</strong></div><div><span>Last verified</span><strong>{localDate(job.lastSeenAt)}</strong></div></div><p className="source-disclaimer">Employment terms and availability are confirmed by the original provider.</p></div><div className="dialog-footer"><button className="secondary-button" onClick={onSave}><Bookmark size={16} fill={saved?'currentColor':'none'}/>{saved?'Saved to your list':'Save for later'}</button><a className="primary-button" href={job.applyUrl} target="_blank" rel="noopener noreferrer">View original & apply<ArrowUpRight size={17}/></a></div></dialog>;
}
function InfoDialog({onClose}:{onClose:()=>void}){const ref=useRef<HTMLDialogElement>(null);useEffect(()=>{ref.current?.showModal();},[]);return <dialog ref={ref} className="info-dialog" onCancel={onClose} aria-labelledby="info-title"><button className="icon-button info-close" onClick={onClose} aria-label="Close information"><X size={20}/></button><h2 id="info-title">More opportunity, fewer open tabs.</h2><p>Nautilus brings public contract and full-time listings from company job boards and talent communities into one searchable place.</p><ul><li><Check size={16}/>Every application opens the original listing.</li><li><Check size={16}/>“New” uses the source’s posting date.</li><li><Check size={16}/>The source directory shows collection health.</li><li><Check size={16}/>Saved roles are stored on this device.</li></ul><button className="primary-button" onClick={onClose}>Got it</button></dialog>;}
