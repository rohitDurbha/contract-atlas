import { load } from 'cheerio/slim';
import type { Job } from '../src/types.js';
import type { SourceConfig } from './sources.js';
import type { Collection } from './adapters.js';
import { date, makeJob, money, safeUrl, workMode } from './normalize.js';

type Row = Record<string, any>;
type Reader = (url:string, headers?:Record<string,string>)=>Promise<string>;
type Robots = (source:SourceConfig)=>Promise<void>;
const unique = (jobs:Job[])=>[...new Map(jobs.map(j=>[j.id,j])).values()];
function result(jobs:Job[],complete:boolean,label:string,advertisedCount?:number,retrievedCount?:number,why?:string):Collection {
  jobs=unique(jobs);
  return {jobs,complete,status:'healthy',advertisedCount,retrievedCount,message:`${label}: collected ${jobs.length} active contract roles${advertisedCount===undefined?'':`; ${advertisedCount} records advertised`}. ${complete?'All listing pages verified.':`Full coverage could not be verified${why?` (${why})`:''}; recent listings retained.`}`};
}

const cardText=(text:string)=>text.replace(/\s+/g,' ').trim().slice(0,160);
const counted=(n:number,one:string,many:string)=>n===1?`1 ${one}`:`${n} ${many}`;
// Says where the listings a board advertises but the reader lacks have gone.
function shortfall(total:number,unique:number,repeated:number,unread:number):string|undefined {
  const missing=Math.max(0,total-unique-repeated-unread);
  return [
    unread?counted(unread,'listing card could not be read','listing cards could not be read'):'',
    repeated?counted(repeated,'listing was repeated','listings were repeated'):'',
    missing?counted(missing,'advertised listing was not found','advertised listings were not found'):'',
  ].filter(Boolean).join(', ') || undefined;
}

// Magnit/WillHire renders listing cards with a count, including cards whose
// detail pages lack JobPosting metadata. Use the board's own page/size controls.
export function parseMagnitPage(source:SourceConfig,html:string,now:string) {
  const $=load(html),jobs:Job[]=[];
  const countText=$('.count-label').text().replace(/\s+/g,' ');
  const count=countText.match(/Found\s+([\d,]+)\s+(?:Jobs|Assignments)/i);
  const advertisedCount=count?Number(count[1].replace(/,/g,'')):undefined;
  // Cards that give no usable role, kept as short text so the refresh log can
  // show what a board counts but the reader cannot place.
  const unread:string[]=[];
  let malformed=0,cards=0;
  $('.job-card').each((_,el)=> {
    const card=$(el),a=card.find('a.job-title').first();
    if(!a.length){unread.push(cardText(card.text()));return;}
    cards++;
    const href=safeUrl(a.attr('href'),source.url),id=a.attr('id')?.match(/mix_title_(\d+)/)?.[1] || href?.match(/\/jobs\/(\d+)/)?.[1];
    const info=card.find('span.info-text').map((_,s)=>$(s).text().replace(/\s+/g,' ').trim()).get();
    const location=info.find(s=>/\((?:remote|hybrid|on.?site)\)/i.test(s)) || info.find(s=>!/^Posted:/i.test(s)&&!/(?:week|month|day|year)\(s\)/i.test(s));
    const posted=info.find(s=>/^Posted:/i.test(s))?.replace(/^Posted:\s*/i,'');
    // Relative labels do not provide an exact timestamp. Leave them unknown.
    const postedAt=posted && !/today|yesterday|ago/i.test(posted)?date(posted):null;
    const job=makeJob(source,{sourceJobId:id || '',title:a.text(),applyUrl:href || '',location,
      workMode:workMode(location),postedAt,category:card.find('small.info-text').first().text(),
      duration:info.find(s=>/(?:week|month|day|year)\(s\)/i.test(s)),
      skills:card.find('.common-skill-chip').map((_,s)=>$(s).text().trim()).get(),
    },now);
    if(job)jobs.push(job);else {malformed++;unread.push(cardText(card.text()));}
  });
  return {jobs,advertisedCount,cards,malformed,unread};
}
export async function magnitFeed(source:SourceConfig,html:string,now:string,read:Reader):Promise<Collection> {
  if(source.id==='applemarcom' && /applecontingentworkforce\.willhire\.co/.test(html) && !/applemarcom\.willhire\.co\/jobs\//.test(html)) {
    return {jobs:[],complete:false,status:'needs_adapter',retireExisting:true,message:'Apple Marcom redirects to the Apple contingent board. A separate public Marcom feed is not available at this registered URL.'};
  }
  let page=parseMagnitPage(source,html,now);
  if(page.advertisedCount===undefined) return {jobs:[],complete:false,status:'needs_adapter',message:'Magnit listing count or cards were not found; the board may have moved. Existing listings retained.'};
  const total=page.advertisedCount;
  let jobs:Job[]=[],seen=new Set<string>(),malformed=0;
  const unread:string[]=[];
  const partial=():Collection=> {
    const distinct=new Set(jobs.map(j=>j.id)).size,repeats=jobs.length-distinct;
    const why=shortfall(total,distinct,repeats,unread.length);
    if(why)console.warn(`Magnit source ${source.id} read ${distinct} of ${total} advertised listings: ${why}.${unread.length?` Unread cards: ${JSON.stringify(unread.slice(0,3))}`:''}`);
    return result(jobs,false,'Magnit public board',total,distinct,why);
  };
  const maxPages=Math.max(1,Math.ceil(total/100));
  if(maxPages>100)return result(page.jobs,false,'Magnit public board',total);
  try {
    for(let number=1;number<=maxPages;number++) {
      if(total>page.cards || number>1) {
        const u=new URL(source.url);u.searchParams.set('page',String(number));u.searchParams.set('size','100');
        page=parseMagnitPage(source,await read(u.href),now);
      }
      const overlaps=number>1 && page.jobs.some(j=>seen.has(j.id));
      jobs.push(...page.jobs);unread.push(...page.unread);malformed+=page.malformed;
      if(page.advertisedCount!==total || overlaps)return partial();
      page.jobs.forEach(j=>seen.add(j.id));
      if(seen.size>=total)break;
    }
  } catch(error) {
    if(!jobs.length)throw error;
    return result(jobs,false,'Magnit public board',total,seen.size);
  }
  return malformed===0 && seen.size===total?result(jobs,true,'Magnit public board',total,seen.size):partial();
}

export function parseOpptly(source:SourceConfig,rows:Row[],portal:string,now:string):Job[] {
  return rows.filter(r=>r.status?.statusName==='Open').map(r=> {
    const locations=r.publish_locations_list || r.publish_locations || [],loc=locations[0] || {};
    return makeJob(source,{sourceJobId:String(r.id || ''),title:r.title,applyUrl:`${portal}/job?id=${encodeURIComponent(r.id)}`,
      description:r.description,location:locations.map((l:Row)=>[l.city,l.state || l.countrySubdivisionName,l.countryName || l.countryCode || l.country].filter(Boolean).join(', ')).join('; '),
      country:loc.countryCode || loc.country,workMode:workMode(r.location_type || loc.type),postedAt:r.postedDate,
      skills:r.skills,duration:r.contractEndDate?`Ends ${r.contractEndDate}`:null,
      payMin:money(loc.minRate),payMax:money(loc.maxRate),currency:loc.currencyCode,payPeriod:loc.rateFrequency?.toLowerCase(),
    },now);
  }).filter((j):j is Job=>!!j);
}
// A tenant portal is always apply-<name>.opptly.ai, which keeps the vendor's own
// site (www.opptly.ai) out when a page links the portal or loads it from a script.
function opptlyPortalInPage(html:string):string|undefined {
  const match=html.match(/https:\/\/apply-[a-z0-9-]+\.opptly\.ai(?=[/"'\s?#<]|$)/i);
  return match?`${match[0].toLowerCase()}/`:undefined;
}
function findOpptlyPortal(html:string):string|undefined {
  const $=load(html);
  return $('iframe[src]').map((_,el)=>$(el).attr('src')).get().find(u=> {
    try{return new URL(u).hostname.endsWith('.opptly.ai');}catch{return false;}
  }) ?? opptlyPortalInPage(html);
}
// The target of a meta refresh or a script that sets the location, resolved against the page.
function redirectTarget(html:string,base:string):string|null {
  const $=load(html);
  const refresh=$('meta[http-equiv]').filter((_,el)=>/^refresh$/i.test($(el).attr('http-equiv')??'')).attr('content')?.match(/url\s*=\s*['"]?([^'";]+)/i)?.[1];
  const scripted=html.match(/location(?:\.href)?\s*=\s*['"]([^'"]+)['"]|location\.(?:replace|assign)\(\s*['"]([^'"]+)['"]/);
  const target=(refresh??scripted?.[1]??scripted?.[2])?.trim();
  if(!target)return null;
  try{const u=new URL(target,base);return /^https?:$/.test(u.protocol)?u.href:null;}catch{return null;}
}
// A bot check served in place of the landing page, such as SiteGround's captcha
// redirect or a "Just a moment" interstitial. It is never followed or answered.
function opptlyChallenge(html:string,title:string):string|null {
  if(/\/\.well-known\/sgcaptcha\//i.test(html))return 'SiteGround bot check';
  if(/^just a moment/i.test(title) || /cf-(?:challenge|chl)/i.test(html))return 'bot check';
  return null;
}
const withNote=(c:Collection,note:string):Collection=>note?{...c,message:c.message+note}:c;
export async function opptlyFeed(source:SourceConfig,html:string,now:string,read:Reader,robots:Robots):Promise<Collection> {
  let landing=html,iframe=findOpptlyPortal(landing);
  const next=iframe?null:redirectTarget(landing,source.url);
  if(next && next!==new URL(source.url).href) {
    // Some landing pages became a short redirect stub, so follow one hop on the same robots rules.
    await robots({...source,url:next});
    landing=await read(next);iframe=findOpptlyPortal(landing);
  }
  let note='';
  if(!iframe) {
    // Say what the page was, so a challenge page or a redesign shows in the source directory.
    const title=load(landing)('title').first().text().replace(/\s+/g,' ').trim().slice(0,80);
    if(landing.length<600)console.warn(`Opptly source ${source.id} answered a short page: ${landing.replace(/\s+/g,' ').slice(0,300)}`);
    const challenge=opptlyChallenge(landing,title);
    if(!source.portal || !challenge)return {jobs:[],complete:false,status:'needs_adapter',message:`No public Opptly job portal is linked by this source. The page answered with ${challenge?`a ${challenge}`:title?`"${title}"`:'no title'} (${landing.length} characters).`};
    // The landing page only names the portal, so a bot check there never stops the
    // public listing API, which is read the same way through the portal named before.
    iframe=`https://apply-${source.portal}.opptly.ai/`;
    note=` The landing page answered a ${challenge}, so the portal it linked before was read.`;
  }
  const portal=new URL(iframe),name=portal.hostname.split('.')[0].replace(/^apply-/,'');
  if(!/^[a-z0-9-]+$/.test(name))throw new Error('Invalid public Opptly portal name.');
  await robots({...source,url:portal.href});
  let jobs:Job[]=[],seen=new Set<string>(),malformed=false;
  try {
    for(let page=1;page<=100;page++) {
      const rows=JSON.parse(await read(`https://76pi7xyxb9.execute-api.us-east-2.amazonaws.com/api/job/getByPortalName/${name}?page=${page}`));
      if(!Array.isArray(rows))throw new Error('Unexpected Opptly public listing response.');
      if(!rows.length)return withNote(result(jobs,!malformed,'Opptly public API'),note);
      if(rows.some(r=>!r.id || seen.has(String(r.id))))return withNote(result(jobs,false,'Opptly public API'),note);
      rows.forEach(r=>seen.add(String(r.id)));
      const parsed=parseOpptly(source,rows,portal.origin,now);
      malformed ||= parsed.length!==rows.filter(r=>r.status?.statusName==='Open').length;
      jobs.push(...parsed);
    }
  } catch(error) {if(!jobs.length)throw error;}
  return withNote(result(jobs,false,'Opptly public API'),note);
}
