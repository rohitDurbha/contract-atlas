import {describe,it,expect} from 'vitest';
import {insightFeed,inspyrFeed,tundraFeed} from '../server/staffing-feeds';
import {SOURCES} from '../server/sources';
const now='2026-10-08T23:00:00Z',inspyr=SOURCES.find(s=>s.id==='inspyr')!,tundra=SOURCES.find(s=>s.id==='tundra')!;
const card=(id:number,type='Direct Placement')=>`<article class="pp-content-post" data-id="${id}"><a class="home_jobs_title" href="/job/${id}">Developer</a><p class="home_jobs_more_info">Houston, TX</p><p class="home_jobs_more_info">${type}</p><meta itemprop="datePublished" content="2026-10-07T19:00:00+00:00"></article>`;
const page=(n:number,ids:number[],total=3)=>`<script>window.FWP_JSON = ${JSON.stringify({preload_data:{settings:{pager:{page:n,total_rows:total,total_pages:2}}}})};</script>${ids.map(i=>card(i)).join('')}`;
const env=(body:any[],total=body.length,pages=1)=>JSON.stringify({body,status:200,headers:{'X-WP-Total':total,'X-WP-TotalPages':pages}});
const row=(id:number)=>({id,meta:{_matador_source_id:String(id)},title:{rendered:'IT &#8211; Developer'},link:`https://community.tundratechnical.ca/jobs/${id}/`,date_gmt:'2026-10-08T20:28:13',country:[504],content:{rendered:'<div class="job-info"><div><i class="ph-map-pin"></i><span>Toronto, Ontario</span></div><div><i class="ph-suitcase"></i><span>Permanent</span></div></div><p>Python developer required</p>'}});
describe('staffing board completeness',()=>{
 it('follows INSPYR pages and keeps permanent labels and source dates',async()=>{
  const r=await inspyrFeed(inspyr,page(1,[1,2]),now,async url=>{expect(new URL(url).searchParams.get('_paged')).toBe('2');return page(2,[3]);});
  expect(r.complete).toBe(true);expect(r.jobs).toHaveLength(3);expect(r.jobs[0].employmentType).toBe('Direct Placement');expect(r.jobs[0].postedAt).toBe('2026-10-07T19:00:00.000Z');
 });
 it('does not mark duplicate, changed, or missing pages complete',async()=>{
  for(const next of [page(2,[1]),page(2,[3],4),page(1,[3])])expect((await inspyrFeed(inspyr,page(1,[1,2]),now,async()=>next)).complete).toBe(false);
  const r=await inspyrFeed(inspyr,page(1,[1,2]),now,async()=>{throw Error('timeout');});expect(r.complete).toBe(false);expect(r.jobs).toHaveLength(2);
 });
 it('walks WordPress headers and preserves country, type and UTC publication date',async()=>{
  const r=await tundraFeed(tundra,now,async url=>url.includes('/country?')?env([{id:504,name:'Canada'}]):env([row(new URL(url).searchParams.get('page')==='1'?1:2)],2,2));
  expect(r.complete).toBe(true);expect(r.jobs).toHaveLength(2);expect(r.jobs[0]).toMatchObject({employmentType:'Permanent',country:'CA',title:'IT – Developer',postedAt:'2026-10-08T20:28:13.000Z'});
 });
 it('reads a fixed term from the text of a Tundra role filed as permanent',async()=>{
  const post=(id:number,title:string,text:string)=>({...row(id),title:{rendered:title},content:{rendered:`<div class="job-info"><div><i class="ph-suitcase"></i><span>Permanent/Direct Hire</span></div></div><p>${text}</p>`}});
  const rows=[post(1,'Software Developer (12-month term)','Employment Type: 12-month term, full-time'),post(2,'Head of Operations','Temporary full-time position, Contract for 1 year'),post(3,'Sales Director','Net revenue over a three-year term'),post(4,'Data Engineer','Permanent, Full Time')];
  const r=await tundraFeed(tundra,now,async url=>url.includes('/country?')?env([]):env(rows));
  expect(r.jobs.map(j=>j.employmentType)).toEqual(['Fixed-term contract','Fixed-term contract','Permanent/Direct Hire','Permanent/Direct Hire']);
 });
 it('retains partial data when a later Tundra page fails; rejects repeated pages',async()=>{
  let r=await tundraFeed(tundra,now,async url=>{if(url.includes('/country?'))return env([]);if(url.includes('page=2&'))throw Error('503');return env([row(1)],2,2);});expect(r.complete).toBe(false);expect(r.jobs).toHaveLength(1);
  r=await tundraFeed(tundra,now,async url=>url.includes('/country?')?env([]):env([row(1)],2,2));expect(r.complete).toBe(false);
 });
});

describe('Insight Global public feed',()=>{
 const now='2026-10-13T20:00:00Z';
 const source=SOURCES.find(s=>s.id==='insightglobal')!;
 const row=(id:number)=>({requisitionId:`00000000-0000-0000-0000-${String(id).padStart(12,'0')}`,jobTitle:'Data Analyst',jobStatus:'active',jobType:'Contract',postedDate:'2026-10-13T12:00:00Z',workRemote:true,payRate:{min:40,max:60,type:'Hourly',currency:'USD'},workAddress:{locality:'San Jose',administrativeArea:'CA'}});
 const page=(n:number,rows:any[],total=2)=>JSON.stringify({jobs:rows,pageMetadata:{size:50,number:n,totalElements:total,totalPages:2}});
 it('collects every page and preserves posting date, employment type, and pay units',async()=>{
  const result=await insightFeed(source,now,async url=>{const n=Number(new URL(url).searchParams.get('page'));return page(n,[row(n)]);});
  expect(result.complete).toBe(true);expect(result.jobs).toHaveLength(2);
  expect(result.jobs[0]).toMatchObject({employmentType:'Contract',postedAt:'2026-10-13T12:00:00.000Z',payPeriod:'hour',workMode:'Remote',description:''});
 });
 it('includes the 90-day boundary and excludes older, missing, and future dates',async()=>{
  const rows=['2026-07-15T20:00:00Z','2026-07-15T19:59:59Z',undefined,'2026-10-14T00:00:00Z'].map((postedDate,i)=>({...row(i+1),postedDate}));
  const result=await insightFeed(source,now,async()=>JSON.stringify({jobs:rows,pageMetadata:{size:50,number:1,totalElements:4,totalPages:1}}));
  expect(result.jobs).toHaveLength(1);expect(result.jobs[0].postedAt).toBe('2026-07-15T20:00:00.000Z');
  expect(result.complete).toBe(true);expect(result.retrievedCount).toBe(4);
 });
 it('drops permanent and direct-hire roles but keeps contract-to-hire',async()=>{
  const rows=['Perm','Direct Placement','Contract To Perm','Right to Hire'].map((jobType,i)=>({...row(i+1),jobType}));
  const result=await insightFeed(source,now,async()=>JSON.stringify({jobs:rows,pageMetadata:{size:50,number:1,totalElements:4,totalPages:1}}));
  expect(result.jobs.map(j=>j.employmentType)).toEqual(['Contract To Perm','Right to Hire']);
 });
 it('continues across batches when the live total changes',async()=>{
  const visited:number[]=[];
  const result=await insightFeed(source,now,async url=>{
   const n=Number(new URL(url).searchParams.get('page'));visited.push(n);
   return JSON.stringify({jobs:[row(n)],pageMetadata:{size:50,number:n,totalElements:n===1?7:8,totalPages:7}});
  });
  expect(visited).toHaveLength(7);expect(result.jobs).toHaveLength(7);expect(result.complete).toBe(false);
 });
 it('reports partial coverage for repeated pages, changed totals, or failures',async()=>{
  for(const next of [page(2,[row(1)]),page(2,[row(2)],3),page(1,[row(2)])]){
   const result=await insightFeed(source,now,async url=>new URL(url).searchParams.get('page')==='1'?page(1,[row(1)]):next);
   expect(result.complete).toBe(false);
  }
  const result=await insightFeed(source,now,async url=>{if(new URL(url).searchParams.get('page')==='2')throw Error('503');return page(1,[row(1)]);});
  expect(result.complete).toBe(false);expect(result.jobs).toHaveLength(1);
 });
});
