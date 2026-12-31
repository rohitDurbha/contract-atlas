import { resolve } from 'node:path';
import { openSQLite } from '../server/sqlite.js';
import { freeFetch } from '../server/free-runtime.js';
import { readFileSync } from 'node:fs';
import { createAtlasMcpHandler } from '../server/mcp.js';
import { isPayModel, type PayModel } from '../server/pay-model.js';
import { createQueryEmbedder } from '../server/semantic-feed.js';
import { BUNDLED_MODEL_DIR, loadFastEmbedder } from '../server/fastembed.js';
import { SUBMIT_PATHS, createSourceSubmitHandler } from '../server/source-submit.js';
import { LOCKED_MESSAGE, createAuth } from '../server/auth.js';
import { fulltimeSnapshot, isProtected, teaser } from '../server/gate.js';
import { FEED_VECTORS_FILE, describedSearch, type DescribedFeed } from '../server/feed-vectors.js';
const {db}=openSQLite(resolve(process.cwd(),'data/atlas.sqlite'),true);
// The query model loads on the first semantic search, from the copy the
// refresh workflow bundles beside the snapshot.
const embedder=createQueryEmbedder(()=>loadFastEmbedder({cacheDir:resolve(process.cwd(),BUNDLED_MODEL_DIR),offline:true}));
const fetcher=freeFetch(db,embedder);
// The pay model is trained by the refresh workflow and bundled beside the
// snapshot. A missing or malformed file only disables estimate_pay.
function loadPayModel():PayModel|null {
  try {const model=JSON.parse(readFileSync(resolve(process.cwd(),'data/pay-model.json'),'utf8'));return isPayModel(model)?model:null;}
  catch {return null;}
}
const payModel=loadPayModel();
const FULLTIME=resolve(process.cwd(),'data/fulltime.json');
const FEED_VECTORS=resolve(process.cwd(),FEED_VECTORS_FILE);
const mcp=createAtlasMcpHandler(db,{payModel:()=>payModel,embedder,fulltime:()=>fulltimeSnapshot(FULLTIME)});
// Accounts switch on once AUTH_SECRET and the Upstash database are set in
// Vercel. Until then every route stays open, as before.
const auth=createAuth(process.env);
const noStore={'Cache-Control':'no-store'};
const locked=()=>Response.json({error:LOCKED_MESSAGE,locked:true},{status:401,headers:noStore});
const submit=createSourceSubmitHandler({env:process.env});
export default {async fetch(request:Request):Promise<Response> {
  const url=new URL(request.url),route=url.searchParams.get('__atlasRoute');
  if(route!==null) {url.pathname='/api/'+route;url.searchParams.delete('__atlasRoute');request=new Request(url,request);}
  const answered=await auth.handle(request);
  if(answered)return answered;
  // The MCP endpoint speaks JSON-RPC over POST, so it is routed before the
  // read-only REST guard. With accounts on it needs a connection key.
  if(url.pathname==='/api/mcp') {
    if(auth.enabled&&!(await auth.mcpUser(request)))return Response.json({jsonrpc:'2.0',id:null,error:{code:-32001,message:'Add your Nautilus connection key as a Bearer token. Sign in on the site and open MCP to create one.'}},{status:401,headers:{...noStore,'WWW-Authenticate':'Bearer realm="nautilus"'}});
    return mcp.fetch(request);
  }
  const user=auth.user(request);
  // The Add a source form. With accounts on, signed-in people may use it.
  if(SUBMIT_PATHS.includes(url.pathname))return submit(request,{accounts:auth.enabled,user,allow:user?(what,perDay)=>auth.allow(user,what,perDay):undefined});
  if(url.pathname==='/api/teaser')return Response.json(await teaser(db,url.searchParams.get('section')??'contract',FULLTIME,{open:Number(url.searchParams.get('open')??NaN),cols:Number(url.searchParams.get('cols')??NaN)}),{headers:noStore});
  if(auth.enabled&&!user&&isProtected(url.pathname))return locked();
  if(url.pathname==='/api/fulltime')return Response.json(fulltimeSnapshot(FULLTIME),{headers:noStore});
  // A described role on the Full-time or Startups feed, ranked by meaning.
  const described=url.pathname.match(/^\/api\/(fulltime|startups)\/described$/);
  if(described)return Response.json(await describedSearch(described[1] as DescribedFeed,(url.searchParams.get('q')??'').slice(0,300),embedder,FEED_VECTORS),{headers:noStore});
  return fetcher(request);
}};
