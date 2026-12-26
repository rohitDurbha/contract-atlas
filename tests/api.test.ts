import { describe,it,expect } from 'vitest';
import worker from '../server/index';
import { ensureDB,jobStatement,markDuplicates } from '../server/db';
import { startRun } from '../server/ingestion';
import { makeJob } from '../server/normalize';
import { SOURCES } from '../server/sources';
import { openSQLite } from '../server/sqlite';
import type { Database } from '../server/database';

const memoryDb=():Database=>openSQLite(':memory:').db;
async function addRole(db:Database,sourceId:string,postedAt=new Date(Date.now()-86400000).toISOString()){
  const source=SOURCES.find(s=>s.id===sourceId)!,now=new Date().toISOString();
  await jobStatement(db,makeJob(source,{sourceJobId:'open-'+sourceId,title:'Software Engineer',applyUrl:'https://example.com/jobs/'+sourceId,postedAt,description:'Builds software.'},now)!).run();
}
async function request(db:Database,path:string,options?:RequestInit){return worker.fetch(new Request('https://atlas.test'+path,options),{DB:db});}
describe('database-backed API',()=> {
  it('shares the 90-day technical-role policy across search, details, facets, and counts',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    const recent=new Date(Date.now()-86400000).toISOString(),old=new Date(Date.now()-95*86400000).toISOString();
    const titles=['Software Engineer','Data Analyst','AI/ML Engineer','Research Scientist','Retail Associate','Account Manager','Data Center Technician','Data Entry Clerk','Data Engineer','ML Engineer','Software Developer'];
    for(let i=0;i<titles.length;i++){
      const job=makeJob(SOURCES[0],{sourceJobId:'scope'+i,title:titles[i],applyUrl:'https://example.com/jobs/'+i,postedAt:i===8?old:i===9?null:i===10?new Date(Date.now()+86400000).toISOString():recent,description:'Uses AI software and data.'},recent)!;
      await jobStatement(db,job).run();
    }
    const feed=await (await request(db,'/api/jobs')).json() as any;
    expect(feed.total).toBe(4);expect(feed.facets.companies[0].count).toBe(4);
    expect((await (await request(db,'/api/jobs?id=meta:scope4')).json() as any).total).toBe(0);
    expect((await request(db,'/api/jobs/meta:scope4')).status).toBe(404);
    expect((await request(db,'/api/jobs/meta:scope0')).status).toBe(200);
    expect((await (await request(db,'/api/overview')).json() as any).totalJobs).toBe(4);
    expect((await (await request(db,'/api/sources')).json() as any[]).find(s=>s.id==='meta').jobCount).toBe(4);
  });

  it('keeps software, cloud and data roles named by their stack in the technical feed',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    const recent=new Date(Date.now()-86400000).toISOString();
    const kept=['Java Engineer','Python Engineer','Sr. .NET Engineer 2','.NET SQL Dev','Azure Databricks Engineer','Senior Cloud Infrastructure Engineer','AWS Architect','Power BI Visualization Specialist','Sr. Tableau Administrator','NodeJS Engineer - REMOTE','Senior iOS Build & Release Engineer','REMOTE - Sr Mobile CI/CD Engineer','UEFI Firmware Engineer IV','QA Analyst III','UAT Tester','Model Validation Quantitative Analyst','Développeur Java API – Guidewire','Engineer, Python'];
    const left=['Sr.Network Engineer','Electrical Engineer','Laboratory QA & Sample Preparation Technician','Explosive Test Collector','Cleared Security Guard/Escort','Account Executive, Columbus, OH','Business Development Manager'];
    const titles=[...kept,...left];
    for(let i=0;i<titles.length;i++) await jobStatement(db,makeJob(SOURCES[0],{sourceJobId:'stack'+i,title:titles[i],applyUrl:'https://example.com/jobs/stack'+i,postedAt:recent},recent)!).run();
    await markDuplicates(db);
    const feed=await (await request(db,'/api/jobs?pageSize=100')).json() as any;
    const listed=new Set<string>();
    for(let page=1;page<=feed.pages;page++) for(const j of (await (await request(db,'/api/jobs?page='+page)).json() as any).jobs) listed.add(j.title);
    expect([...listed].sort()).toEqual([...kept].sort());
    expect(feed.total).toBe(kept.length);
  });

  it('leaves out support work that only names research in its title',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    const recent=new Date(Date.now()-86400000).toISOString();
    const kept=['Research Scientist','Research Collaborator V','UX Researcher','FPGA Research Engineer','Research Associate – Oncology Translational Research','Security Researcher','Billing Data Analyst','Nurse Informatics Data Analyst','Research Billing Data Engineer'];
    const left=['Research Billing Specialist','Clinical Research Nurse (Phase 1 Team)','Photo Research Producer (On-site)','Parts Research & Quality','Research Security Specialist','Research Security Manager'];
    const titles=[...kept,...left];
    for(let i=0;i<titles.length;i++) await jobStatement(db,makeJob(SOURCES[0],{sourceJobId:'research'+i,title:titles[i],applyUrl:'https://example.com/jobs/research'+i,postedAt:recent},recent)!).run();
    await markDuplicates(db);
    const listed=new Set<string>();
    const first=await (await request(db,'/api/jobs')).json() as any;
    for(let page=1;page<=first.pages;page++) for(const j of (await (await request(db,'/api/jobs?page='+page)).json() as any).jobs) listed.add(j.title);
    expect([...listed].sort()).toEqual([...kept].sort());
    expect(first.total).toBe(kept.length);
  });

  it('lists one posting per repeated role and hides permanent roles',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    const day=(n:number)=>new Date(Date.now()-n*86400000).toISOString();
    const add=(id:string,title:string,location:string,postedAt:string,employmentType='Contract')=>jobStatement(db,{...makeJob(SOURCES[0],{sourceJobId:id,title,location,applyUrl:'https://example.com/jobs/'+id,postedAt},day(0))!,employmentType}).run();
    await add('a','Data Labeling Analyst II','Bell Gardens, CA',day(5));
    await add('b','Data Labeling Analyst II','Bell Gardens, CA',day(2));
    await add('c','data labeling analyst ii ','bell gardens, ca',day(9));
    await add('d','Data Labeling Analyst II','Menlo Park, CA',day(3));
    await add('e','Data Scientist','Remote',day(1),'Perm');
    await add('f','Data Engineer','Remote',day(1),'Contract To Perm');
    // The refresh flags reposts once, and the feed reads that flag.
    await markDuplicates(db);
    const feed=await (await request(db,'/api/jobs')).json() as any;
    expect(feed.jobs.map((j:any)=>j.id).sort()).toEqual(['meta:b','meta:d','meta:f']);
    expect((await (await request(db,'/api/overview')).json() as any).totalJobs).toBe(3);
    expect((await request(db,'/api/jobs/meta:a')).status).toBe(404);
  });
  it('provides pagination, multi-filter intersections, and safe literal search',async()=> {
    const db=memoryDb();await ensureDB(db);
    const response=await request(db,'/api/jobs?mode=Remote&category=Engineering+%26+IT');
    expect(response.status).toBe(200);const data=await response.json() as any;
    expect(data.jobs.every((j:any)=>j.workMode==='Remote'&&j.category==='Engineering & IT')).toBe(true);expect(data.jobs.length).toBeLessThanOrEqual(18);
    const malicious=await request(db,"/api/jobs?q=%27%20OR%201%3D1%20--");expect((await malicious.json() as any).total).toBe(0);
  });
  it('upserts without creating duplicate roles or resetting first discovery',async()=> {
    const db=memoryDb();await ensureDB(db);const s=SOURCES[0];
    const first=makeJob(s,{sourceJobId:'stable-id',title:'Data Engineer',postedAt:new Date().toISOString(),applyUrl:'https://us.meta.talentnet.community/jobs/stable-id'},'2026-09-01T00:00:00.000Z')!;
    await jobStatement(db,first).run();await jobStatement(db,{...first,title:'Senior Data Engineer',firstSeenAt:'2026-09-30T00:00:00.000Z',lastSeenAt:'2026-09-30T00:00:00.000Z'}).run();
    const r=await request(db,'/api/jobs?id=meta%3Astable-id');const d=await r.json() as any;
    expect(d.total).toBe(1);expect(d.jobs[0].title).toBe('Senior Data Engineer');expect(d.jobs[0].firstSeenAt).toBe('2026-09-01T00:00:00.000Z');expect(d.jobs[0].lastSeenAt).toBe('2026-09-30T00:00:00.000Z');
  });
  it('hides archived restricted sources and roles without deleting history',async()=> {
    const db=memoryDb();await ensureDB(db);
    await db.prepare("INSERT OR IGNORE INTO sources(id,company,provider,url,country,status) VALUES('adm','ADM','TalentNet','https://example.com','US','blocked')").run();
    const job=makeJob({...SOURCES[0],id:'adm',company:'ADM'},{sourceJobId:'archived',title:'Archived Analyst',applyUrl:'https://example.com/jobs/1'},'2026-09-01T00:00:00Z')!;
    await jobStatement(db,job).run();
    expect((await (await request(db,'/api/jobs?company=ADM')).json() as any).total).toBe(0);
    expect((await request(db,'/api/jobs/adm:archived')).status).toBe(404);
    expect((await (await request(db,'/api/sources')).json() as any[]).some(s=>s.id==='adm')).toBe(false);
    expect((await (await request(db,'/api/overview')).json() as any).sourceCount).toBe(43);
    expect(await db.prepare("SELECT id FROM sources WHERE id='adm'").first()).toBeTruthy();
  });
  it('shares a refresh run across repeated triggers',async()=> {
    const db=memoryDb();await ensureDB(db);const a=await startRun(db),b=await startRun(db);expect(a.id).toBe(b.id);
  });
  it('exposes no write routes and reports that refresh runs elsewhere',async()=> {
    const db=memoryDb();await ensureDB(db);
    const runs=await db.prepare('SELECT count(*) AS n FROM runs').first<any>();
    for(const path of ['/api/refresh','/api/refresh/00000000-0000-0000-0000-000000000000/step','/api/settings/schedule'])
      expect((await request(db,path,{method:'POST',body:'{"enabled":true}'})).status).toBe(404);
    expect(await db.prepare('SELECT count(*) AS n FROM runs').first<any>()).toEqual(runs);
    expect(await db.prepare("SELECT value FROM settings WHERE key='schedule_enabled'").first()).toBeNull();
    expect(await (await request(db,'/api/access')).json()).toEqual({canRefresh:false});
    expect(worker).not.toHaveProperty('scheduled');
  });
  it('answers unknown non-API paths with a JSON 404 instead of a static asset fallback',async()=> {
    const db=memoryDb();const response=await request(db,'/index.html');
    expect(response.status).toBe(404);expect(await response.json()).toEqual({error:'Not found.'});
  });
  it('exposes original source health',async()=> {
    const db=memoryDb();
    const response=await request(db,'/api/sources');const sources=await response.json() as any[];expect(sources).toHaveLength(43);expect(sources.every(s=>typeof s.status==='string')).toBe(true);
  });
  it('distinguishes fully retrieved feeds from readable but partial feeds',async()=>{
    const db=memoryDb();await ensureDB(db);
    await db.prepare("UPDATE sources SET status='error'").run();
    await db.prepare("UPDATE sources SET status='healthy' WHERE id IN ('meta','pinterest')").run();
    await db.prepare("INSERT INTO source_coverage(source_id,complete,advertised_count,fetched_count,checked_at) VALUES('meta',1,298,298,?) ON CONFLICT(source_id) DO UPDATE SET complete=1,advertised_count=298,fetched_count=298").bind('2026-09-30T22:00:00.000Z').run();
    await db.prepare("INSERT INTO source_coverage(source_id,complete,fetched_count,checked_at) VALUES('pinterest',0,1,?) ON CONFLICT(source_id) DO UPDATE SET complete=0").bind('2026-09-30T22:00:00.000Z').run();
    await addRole(db,'meta');await addRole(db,'pinterest');
    const rows=await (await request(db,'/api/sources')).json() as any[];
    expect(rows.find(s=>s.id==='meta')).toMatchObject({coverage:'complete',advertisedCount:298,fetchedCount:298});
    expect(rows.find(s=>s.id==='pinterest').coverage).toBe('partial');
    expect(rows.find(s=>s.id==='boeing').coverage).toBe('unavailable');
    const overview=await (await request(db,'/api/overview')).json() as any;
    expect(overview).toMatchObject({healthySources:2,completeSources:1,partialSources:1,emptySources:0});
  });
  it('marks readable sources with no open roles as empty and leaves them out of the loaded counts',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    await db.prepare("UPDATE sources SET status='error'").run();
    await db.prepare("UPDATE sources SET status='healthy' WHERE id IN ('meta','pinterest','boeing')").run();
    await db.prepare("INSERT INTO source_coverage(source_id,complete,advertised_count,fetched_count,checked_at) VALUES('meta',1,1,1,?),('pinterest',1,0,0,?),('boeing',0,0,0,?) ON CONFLICT(source_id) DO UPDATE SET complete=excluded.complete").bind('2026-09-30T22:00:00.000Z','2026-09-30T22:00:00.000Z','2026-09-30T22:00:00.000Z').run();
    await addRole(db,'meta');
    const rows=await (await request(db,'/api/sources')).json() as any[];
    expect(rows.find(s=>s.id==='meta')).toMatchObject({empty:false,jobCount:1,coverage:'complete'});
    expect(rows.find(s=>s.id==='pinterest')).toMatchObject({empty:true,jobCount:0,coverage:'complete'});
    expect(rows.find(s=>s.id==='boeing')).toMatchObject({empty:true,jobCount:0,coverage:'partial'});
    expect(rows.filter(s=>s.status!=='healthy').every(s=>s.empty===false)).toBe(true);
    const overview=await (await request(db,'/api/overview')).json() as any;
    expect(overview).toMatchObject({sourceCount:43,healthySources:1,completeSources:1,partialSources:0,emptySources:2});
  });
  it('treats a source whose only roles fall outside the feed window as empty',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    await db.prepare("UPDATE sources SET status='healthy' WHERE id='meta'").run();
    await addRole(db,'meta',new Date(Date.now()-120*86400000).toISOString());
    const meta=(await (await request(db,'/api/sources')).json() as any[]).find(s=>s.id==='meta');
    expect(meta).toMatchObject({empty:true,jobCount:0});
  });
  it('serves market trends for the trends page with the same feed policy',async()=>{
    const db=memoryDb();await ensureDB(db);await db.prepare('DELETE FROM jobs').run();
    await addRole(db,'meta');await addRole(db,'pinterest',new Date(Date.now()-120*86400000).toISOString());
    const trends=await (await request(db,'/api/trends?weeks=4&skills=5')).json() as any;
    expect(trends.window).toMatchObject({weeks:4,category:null,company:null});
    expect(trends.totals.roles).toBe(1);
    expect(trends.volume.reduce((n:number,v:any)=>n+v.roles,0)).toBe(1);
    const clamped=await (await request(db,'/api/trends?weeks=abc&category=Nothing')).json() as any;
    expect(clamped.window).toMatchObject({weeks:12,category:'Nothing'});
    expect(clamped.totals.roles).toBe(0);
  });
});
