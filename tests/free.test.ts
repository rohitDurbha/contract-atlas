import { mkdtemp,readFile,rm,copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe,it,expect,vi } from 'vitest';
import { openSQLite } from '../server/sqlite';
import { ensureDB, hydrate } from '../server/db';
import { freeFetch } from '../server/free-runtime';
vi.mock('../server/adapters',()=>({collectSource:vi.fn(async(source:any)=>({jobs:[],status:source.id==='meta'?'blocked':'healthy',message:'Test collection result',complete:false}))}));
import { collectSource } from '../server/adapters';
import { SOURCES } from '../server/sources';
import { makeJob } from '../server/normalize';
import { runScheduled, startRun, stepRun } from '../server/ingestion';
import publicAPI from '../api/index';

describe('free standalone snapshot',()=>{
  it('preserves search parameters when Vercel rewrites API paths',async()=>{
    const result=await publicAPI.fetch(new Request('https://atlas.test/api/index?__atlasRoute=jobs&q=Data%20Labeling%20Analyst'));
    expect(result.status).toBe(200);
    expect((await result.json() as any).total).toBeGreaterThan(0);
    expect((await publicAPI.fetch(new Request('https://atlas.test/api/index?__atlasRoute=sources'))).status).toBe(200);
    expect((await publicAPI.fetch(new Request('https://atlas.test/api/index?__atlasRoute=refresh',{method:'POST'}))).status).toBe(405);
  });
  it('serves the persisted feed with public read-only search and preserves the database bytes',async()=>{
    const dir=await mkdtemp(join(tmpdir(),'atlas-free-')),path=join(dir,'atlas.sqlite');
    try {
      await copyFile('data/atlas.sqlite',path);
      const writer=openSQLite(path);try{await ensureDB(writer.db);}finally{writer.close();}
      const before=await readFile(path),reader=openSQLite(path,true),fetcher=freeFetch(reader.db);
      try {
        for(const route of ['/api/overview','/api/sources','/api/jobs?q=Data%20Labeling%20Analyst','/api/jobs?page=2','/api/jobs?sort=pay','/api/runs'])expect((await fetcher(new Request('https://atlas.test'+route))).status).toBe(200);
        const sources=await (await fetcher(new Request('https://atlas.test/api/sources'))).json() as any[];
        // Every built-in source is in the snapshot, plus any added through the form.
        expect(sources.length).toBeGreaterThanOrEqual(SOURCES.length);for(const s of SOURCES)expect(sources.some(x=>x.id===s.id)).toBe(true);
        const roles=await (await fetcher(new Request('https://atlas.test/api/jobs?q=Data%20Labeling%20Analyst'))).json() as any;expect(roles.total).toBeGreaterThan(0);
        const access=await (await fetcher(new Request('https://atlas.test/api/access'))).json();expect(access).toEqual({canRefresh:false});
        expect((await fetcher(new Request('https://atlas.test/api/refresh',{method:'POST'}))).status).toBe(405);
      }finally{reader.close();}
      expect(createHash('sha256').update(await readFile(path)).digest('hex')).toBe(createHash('sha256').update(before).digest('hex'));
    }finally{await rm(dir,{recursive:true,force:true});}
  // This test copies and queries the full real snapshot, which takes longer
  // than the default five seconds on shared CI runners.
  },30_000);
  it('records source failures without removing previous roles or resetting last-success history',async()=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      const before=await db.prepare("SELECT last_success_at FROM sources WHERE id='meta'").first<any>();
      const count=await db.prepare("SELECT count(*) AS n FROM jobs WHERE source_id='meta' AND active=1").first<any>();
      const run=await runScheduled(db);expect(run.status).toBe('partial');expect(run.sourceCount).toBe(43);expect(run.successCount).toBe(42);
      const after=await db.prepare("SELECT status,last_success_at FROM sources WHERE id='meta'").first<any>();
      expect(after.status).toBe('blocked');expect(after.last_success_at).toBe(before.last_success_at);
      expect((await db.prepare("SELECT count(*) AS n FROM jobs WHERE source_id='meta' AND active=1").first<any>()).n).toBe(count.n);
    }finally{close();}
  });
});

describe('source identity reconciliation',()=>{
  it('merges changed IDs and repeated URLs without resetting first seen or descriptions',async()=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      const row=await db.prepare("SELECT * FROM jobs WHERE source_id='meta' LIMIT 1").first<any>();
      const old=hydrate(row),now=new Date().toISOString();
      vi.mocked(collectSource).mockResolvedValueOnce({status:'healthy',complete:true,message:'ok',jobs:[
        {...old,id:'meta:changed-id',description:'',firstSeenAt:now,lastSeenAt:now,postedAt:null},
        {...old,id:'meta:another-id',description:'',firstSeenAt:now,lastSeenAt:now,postedAt:null}
      ]});
      const run=await startRun(db);
      await db.prepare('UPDATE runs SET cursor=? WHERE id=?').bind(SOURCES.findIndex(s=>s.id==='meta'),run.id).run();
      const result=await stepRun(db,run.id);
      expect(result.newCount).toBe(0);expect(result.jobCount).toBe(1);
      const saved=hydrate(await db.prepare('SELECT * FROM jobs WHERE id=?').bind(old.id).first());
      expect(saved.id).toBe(old.id);expect(saved.firstSeenAt).toBe(old.firstSeenAt);
      expect(saved.description).toBe(old.description);expect(saved.postedAt).toBe(old.postedAt);
      expect(saved.lastSeenAt).toBe(now);
      expect((await db.prepare('SELECT count(*) n FROM jobs WHERE source_id=? AND apply_url=?').bind(old.sourceId,old.applyUrl).first<any>()).n).toBe(1);
    }finally{close();}
  });
  it('rolls back a bad source and continues the remaining sources',async()=>{
    const {db,close}=openSQLite(':memory:');
    const log=vi.spyOn(console,'error').mockImplementation(()=>{});
    try {
      await ensureDB(db);
      const old=hydrate(await db.prepare("SELECT * FROM jobs WHERE source_id='meta' LIMIT 1").first());
      const history=await db.prepare("SELECT last_success_at FROM sources WHERE id='meta'").first<any>();
      vi.mocked(collectSource).mockResolvedValueOnce({status:'healthy',complete:true,retireExisting:true,message:'ok',jobs:[
        {...old,title:'Should roll back'}, {...old,id:'meta:invalid',applyUrl:old.applyUrl+'?different',location:null as any}
      ]});
      const run=await runScheduled(db);
      expect(run.status).toBe('partial');expect(run.successCount).toBe(42);
      const saved=hydrate(await db.prepare('SELECT * FROM jobs WHERE id=?').bind(old.id).first());
      expect(saved.title).toBe(old.title);expect(saved.active).toBe(true);
      const source=await db.prepare("SELECT status,last_success_at FROM sources WHERE id='meta'").first<any>();
      expect(source.status).toBe('error');expect(source.last_success_at).toBe(history.last_success_at);
    }finally{log.mockRestore();close();}
  });
});

describe('feed safety guards',()=>{
  it.each([
    {jobs:[],advertisedCount:undefined,retrievedCount:0},
    {jobs:[],advertisedCount:10,retrievedCount:0}
  ])('retains old roles when an empty or incomplete feed claims completeness',async feed=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.prepare("UPDATE jobs SET last_seen_at='2020-01-01T00:00:00.000Z' WHERE source_id='meta'").run();
      const before=await db.prepare("SELECT count(*) n FROM jobs WHERE source_id='meta' AND active=1").first<any>();
      vi.mocked(collectSource).mockResolvedValueOnce({...feed,status:'healthy',complete:true,retireExisting:true,message:'test'});
      const run=await startRun(db);
      await db.prepare('UPDATE runs SET cursor=? WHERE id=?').bind(SOURCES.findIndex(s=>s.id==='meta'),run.id).run();
      await stepRun(db,run.id);
      expect((await db.prepare("SELECT count(*) n FROM jobs WHERE source_id='meta' AND active=1").first<any>()).n).toBe(before.n);
      expect((await db.prepare("SELECT complete FROM source_coverage WHERE source_id='meta'").first<any>()).complete).toBe(0);
    }finally{close();}
  });
  it('permits an explicitly confirmed empty feed to expire old listings',async()=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      await db.prepare("UPDATE jobs SET last_seen_at='2020-01-01T00:00:00.000Z' WHERE source_id='meta'").run();
      vi.mocked(collectSource).mockResolvedValueOnce({jobs:[],advertisedCount:0,retrievedCount:0,status:'healthy',complete:true,message:'confirmed zero'});
      const run=await startRun(db);
      await db.prepare('UPDATE runs SET cursor=? WHERE id=?').bind(SOURCES.findIndex(s=>s.id==='meta'),run.id).run();
      await stepRun(db,run.id);
      expect((await db.prepare("SELECT count(*) n FROM jobs WHERE source_id='meta' AND active=1").first<any>()).n).toBe(0);
    }finally{close();}
  });
  it.each([
    {name:'nearly whole board',retrievedCount:248,advertisedCount:251,daysUnseen:8,retired:true},
    {name:'nearly whole board missing a role for only a few days',retrievedCount:248,advertisedCount:251,daysUnseen:5,retired:false},
    {name:'board cut short',retrievedCount:200,advertisedCount:251,daysUnseen:60,retired:false},
    {name:'partial read without an advertised count',retrievedCount:248,advertisedCount:undefined,daysUnseen:60,retired:false},
  ])('decides on long unseen roles for a $name',async({retrievedCount,advertisedCount,daysUnseen,retired})=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      const seen=new Date(Date.now()-daysUnseen*86_400_000).toISOString(),now=new Date().toISOString();
      await db.prepare("UPDATE jobs SET last_seen_at=? WHERE source_id='meta'").bind(seen).run();
      const listed=hydrate(await db.prepare("SELECT * FROM jobs WHERE source_id='meta' AND active=1 LIMIT 1").first());
      const before=await db.prepare("SELECT count(*) n FROM jobs WHERE source_id='meta' AND active=1").first<any>();
      vi.mocked(collectSource).mockResolvedValueOnce({jobs:[{...listed,lastSeenAt:now}],advertisedCount,retrievedCount,status:'healthy',complete:false,message:'partial'});
      const run=await startRun(db);
      await db.prepare('UPDATE runs SET cursor=? WHERE id=?').bind(SOURCES.findIndex(s=>s.id==='meta'),run.id).run();
      await stepRun(db,run.id);
      const after=await db.prepare("SELECT count(*) n FROM jobs WHERE source_id='meta' AND active=1").first<any>();
      expect(before.n).toBeGreaterThan(1);
      expect(after.n).toBe(retired?1:before.n);
      expect((await db.prepare("SELECT complete FROM source_coverage WHERE source_id='meta'").first<any>()).complete).toBe(0);
    }finally{close();}
  });
  it('dates a role its board marks as opening later to the moment it was first seen, and keeps that date',async()=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);
      const source=SOURCES.find(s=>s.id==='meta')!;
      const later=new Date(Date.now()+19*86_400_000).toISOString();
      const read=()=>{const now=new Date().toISOString();return makeJob(source,{sourceJobId:'opens-later',title:'Data Engineer',applyUrl:'https://us.meta.talentnet.community/jobs/opens-later',postedAt:later},now)!;};
      const step=async()=>{
        vi.mocked(collectSource).mockResolvedValueOnce({jobs:[read()],status:'healthy',complete:false,message:'partial'});
        const run=await startRun(db);
        await db.prepare('UPDATE runs SET cursor=? WHERE id=?').bind(SOURCES.findIndex(s=>s.id==='meta'),run.id).run();
        await stepRun(db,run.id);
        await db.prepare("UPDATE runs SET status='completed'").run();await db.prepare('DELETE FROM leases').run();
        return db.prepare("SELECT posted_at,first_seen_at,data FROM jobs WHERE id='meta:opens-later'").first<any>();
      };
      const first=await step();
      expect(first.posted_at).toBe(first.first_seen_at);
      expect(JSON.parse(first.data).postedAt).toBe(first.first_seen_at);
      await new Promise(r=>setTimeout(r,5));
      const second=await step();
      expect([second.posted_at,second.first_seen_at]).toEqual([first.posted_at,first.first_seen_at]);
    }finally{close();}
  });
  it('continues after a collector throws unexpectedly',async()=>{
    const {db,close}=openSQLite(':memory:');
    try {
      await ensureDB(db);vi.mocked(collectSource).mockRejectedValueOnce(new Error('network reset'));
      const run=await runScheduled(db);expect(run.status).toBe('partial');expect(run.successCount).toBe(42);
    }finally{close();}
  });
});
