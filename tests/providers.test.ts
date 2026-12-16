import { describe, expect, it, vi } from 'vitest';
import { magnitFeed, opptlyFeed, parseMagnitPage } from '../server/public-feeds';
import { SOURCES, type SourceConfig } from '../server/sources';
const now='2026-10-08T21:00:00.000Z';
const base:SourceConfig={id:'test',company:'Test',provider:'Magnit',country:'US',url:'https://example.willhire.co/jobs',contractOnly:true};
const card=(id:number)=>`<div class="job-card"><a class="job-title" id="mix_title_${id}" href="/jobs/${id}-analyst">Analyst ${id}</a><span class="info-text">Boston (Hybrid)</span><span class="info-text">Posted: Today</span></div>`;
const board=(total:number,ids:number[])=>`<div class="count-label">Found <span>${total}</span> Jobs</div>${ids.map(card).join('')}`;
describe('complete public provider feeds',()=> {
  it('Magnit reads all pages at the requested size, preserves stable IDs and leaves relative dates unknown',async()=> {
    const requests:string[]=[];
    const r=await magnitFeed(base,board(101,[1]),now,async url=>{requests.push(url);const page=new URL(url).searchParams.get('page');return page==='1'?board(101,Array.from({length:100},(_,i)=>i+1)):board(101,[101]);});
    expect(r.complete).toBe(true);expect(r.jobs).toHaveLength(101);
    expect(requests.map(u=>new URL(u).searchParams.get('page'))).toEqual(['1','2']);
    expect(r.jobs[0]).toMatchObject({id:'test:1',postedAt:null,workMode:'Hybrid'});
  });
  it('Magnit says why a board comes up short and passes on how much of it was read',async()=> {
    const log=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try {
      const unreadable=board(3,[1,2,3]).replace('id="mix_title_3"','').replace('/jobs/3','/openings/three');
      const short=await magnitFeed(base,unreadable,now,async()=>unreadable);
      expect(short).toMatchObject({complete:false,advertisedCount:3,retrievedCount:2});
      expect(short.message).toContain('1 listing card could not be read');
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Magnit source test'));
      const repeated=await magnitFeed(base,board(3,[1,2,2]),now,async()=>board(3,[1,2,2]));
      expect(repeated.message).toContain('1 listing was repeated');
      const missing=await magnitFeed(base,board(3,[1,2]),now,async()=>board(3,[1,2]));
      expect(missing.message).toContain('1 advertised listing was not found');
    } finally {log.mockRestore();}
  });
  it('Magnit verifies empty boards but fails closed for repeated or changed pages',async()=> {
    expect((await magnitFeed(base,board(0,[]),now,async()=>{throw Error('unexpected request');})).complete).toBe(true);
    expect((await magnitFeed(base,board(101,[1]),now,async()=>board(101,[1]))).complete).toBe(false);
    expect(parseMagnitPage(base,'<div>No jobs</div>',now).advertisedCount).toBeUndefined();
  });
  it('Opptly exhausts the linked public portal and does not copy another tenant or closed roles',async()=> {
    const source={...base,provider:'Raise' as const,url:'https://example.raise.jobs/'};
    const requests:string[]=[];
    const r=await opptlyFeed(source,'<iframe src="https://apply-example.opptly.ai/"></iframe>',now,async url=>{requests.push(url);return JSON.stringify(url.endsWith('page=1')?[{id:1,title:'Analyst',status:{statusName:'Open'},postedDate:'2026-10-06',location_type:'Remote'},{id:2,title:'Closed',status:{statusName:'Closed'}}]:[]);},async()=>{});
    expect(r.complete).toBe(true);expect(requests).toHaveLength(2);expect(requests[0]).toContain('/example?page=1');
    expect(r.jobs).toHaveLength(1);expect(r.jobs[0].applyUrl).toBe('https://apply-example.opptly.ai/job?id=1');
  });
  it('Opptly finds a portal linked or loaded outside an iframe, but never the vendor site',async()=> {
    const source={...base,provider:'Raise' as const,url:'https://example.raise.jobs/'};
    const rows=async(url:string)=>JSON.stringify(url.endsWith('page=1')?[{id:7,title:'Analyst',status:{statusName:'Open'}}]:[]);
    const linked=await opptlyFeed(source,'<a href="https://www.opptly.ai/">Powered by Opptly</a><a href="https://apply-example.opptly.ai/jobs">Search jobs</a>',now,rows,async()=>{});
    expect(linked.jobs[0].applyUrl).toBe('https://apply-example.opptly.ai/job?id=7');
    const scripted=await opptlyFeed(source,'<div id="root"></div><script>window.portal="https://apply-example.opptly.ai/embed";</script>',now,rows,async()=>{});
    expect(scripted.jobs).toHaveLength(1);
    const vendorOnly=await opptlyFeed(source,'<html><head><title>Just a moment...</title></head><a href="https://www.opptly.ai/">Opptly</a></html>',now,rows,async()=>{});
    expect(vendorOnly.status).toBe('needs_adapter');
    expect(vendorOnly.message).toBe('No public Opptly job portal is linked by this source. The page answered with a bot check (100 characters).');
  });
  it('Opptly reads the portal named before when the landing page answers a bot check, and never follows the check',async()=> {
    // The Dec 14 refresh got this SiteGround captcha stub from all three Raise landing pages.
    const stub='<html><head><link rel="icon" href="data:;"><meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/?r=%2F&y=ipc:1.2.3.4:1797269206.251"></meta></head></html>';
    const source={...base,provider:'Raise' as const,url:'https://example.raise.jobs/',portal:'example-talent'};
    const requests:string[]=[],checked:string[]=[];
    const read=async(url:string)=>{requests.push(url);return JSON.stringify(url.endsWith('page=1')?[{id:5,title:'Analyst',status:{statusName:'Open'}}]:[]);};
    const r=await opptlyFeed(source,stub,now,read,async s=>{checked.push(s.url);});
    expect(r.status).toBe('healthy');expect(r.complete).toBe(true);
    expect(r.jobs[0].applyUrl).toBe('https://apply-example-talent.opptly.ai/job?id=5');
    expect(r.message).toBe('Opptly public API: collected 1 active contract roles. All listing pages verified. The landing page answered a SiteGround bot check, so the portal it linked before was read.');
    expect(requests.every(u=>u.includes('/getByPortalName/example-talent?'))).toBe(true);
    expect(checked).toEqual(['https://apply-example-talent.opptly.ai/']);
    // Without a known portal the check is reported, and a page that is not a bot check never uses the known portal.
    const unknown=await opptlyFeed({...source,portal:undefined},stub,now,read,async()=>{});
    expect(unknown.status).toBe('needs_adapter');expect(unknown.message).toContain('answered with a SiteGround bot check');
    const redesign=await opptlyFeed(source,'<html><head><title>New careers site</title></head><body>Welcome</body></html>',now,read,async()=>{});
    expect(redesign.status).toBe('needs_adapter');expect(redesign.message).toContain('"New careers site"');
    // Each Raise source names the portal its landing page linked when it last read.
    expect(Object.fromEntries(SOURCES.filter(s=>s.provider==='Raise').map(s=>[s.id,s.portal]))).toEqual({enbridge:'enbridge-contingent-talent-community',epiq:'epiq',applied:'applied-materials'});
  });
  it('Opptly follows one redirect stub to the page that links the portal, within robots rules',async()=> {
    const source={...base,provider:'Raise' as const,url:'https://example.raise.jobs/'};
    const requests:string[]=[],checked:string[]=[];
    const pages:Record<string,string>={'https://example.raise.jobs/careers':'<iframe src="https://apply-example.opptly.ai/"></iframe>'};
    const read=async(url:string)=>{requests.push(url);return pages[url]??JSON.stringify(url.endsWith('page=1')?[{id:3,title:'Analyst',status:{statusName:'Open'}}]:[]);};
    const robots=async(s:{url:string})=>{checked.push(s.url);};
    const meta=await opptlyFeed(source,'<html><head><meta http-equiv="refresh" content="0; url=/careers"></head></html>',now,read,robots);
    expect(meta.jobs).toHaveLength(1);expect(requests[0]).toBe('https://example.raise.jobs/careers');expect(checked[0]).toBe('https://example.raise.jobs/careers');
    const script=await opptlyFeed(source,'<script>window.location.href = "https://example.raise.jobs/careers";</script>',now,read,robots);
    expect(script.jobs).toHaveLength(1);
    // A stub that points back at itself is not followed forever.
    const loop=await opptlyFeed(source,'<script>location.replace("/")</script>',now,async url=>url==='https://example.raise.jobs/'?'<script>location.replace("/")</script>':'[]',robots);
    expect(loop.status).toBe('needs_adapter');expect(loop.message).toContain('(38 characters)');
  });
  it('Opptly repeated pages and mid-run failures retain data without claiming full coverage',async()=> {
    const source={...base,provider:'Raise' as const};const html='<iframe src="https://apply-example.opptly.ai/"></iframe>';
    const r=await opptlyFeed(source,html,now,async()=>JSON.stringify([{id:1,title:'Analyst',status:{statusName:'Open'}}]),async()=>{});
    expect(r.complete).toBe(false);expect(r.jobs).toHaveLength(1);
  });
});
