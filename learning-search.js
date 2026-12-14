import fs from "node:fs/promises";
import path from "node:path";

const LOCAL_FILE=process.env.ISAAC_LEARNING_FILE||path.join(process.cwd(),"isaac-learning-store.json");

function normalize(text){
 return String(text||"").toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .replace(/[^a-z0-9\s]/g," ")
  .replace(/\s+/g," ").trim();
}

function tokens(text){
 const stop=new Set(["a","o","as","os","um","uma","uns","umas","de","da","do","das","dos","e","em","no","na","nos","nas","por","para","com","sem","que","qual","quais","quem","como","onde","quando","me","te","se","sobre","foi","era","é","ser","sao","são"]);
 return normalize(text).split(" ").filter(x=>x.length>2&&!stop.has(x));
}

function score(query,content,meta=""){
 const q=tokens(query), c=new Set(tokens(content+" "+meta));
 if(!q.length)return 0;
 let hits=0;
 for(const t of q)if(c.has(t))hits++;
 return hits/q.length;
}
function recencyBoost(createdAt){
 const t=Date.parse(createdAt||"");
 if(!Number.isFinite(t))return 0;
 const days=Math.max(0,(Date.now()-t)/86400000);
 return Math.max(0,0.12-Math.min(0.12,days/365*0.12));
}
function typeBoost(row){
 const type=String(row?.learning_type||row?.type||"").toLowerCase();
 if(type==="correction")return 0.12;
 if(type==="rule")return 0.08;
 if(type==="fact")return 0.04;
 return 0;
}

async function readLocal(){
 let db={conversations:[],learning:[]};
 try{db=JSON.parse(await fs.readFile(LOCAL_FILE,"utf8"));}catch{}
 return Array.isArray(db.learning)?db.learning:[];
}

function supabaseConfigured(){
 return Boolean(String(process.env.SUPABASE_URL||"").trim()&&String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_KEY||"").trim());
}

async function readSupabase(){
 if(!supabaseConfigured())return[];
 try{
  const base=String(process.env.SUPABASE_URL||"").trim().replace(/\/$/,"");
  const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_KEY||"").trim();
  const url=base+"/rest/v1/isaac_learning?select=*&order=created_at.desc&limit=5000";
  const response=await fetch(url,{headers:{apikey:key,Authorization:"Bearer "+key},signal:AbortSignal.timeout(5000)});
  if(!response.ok)return[];
  const rows=await response.json();
  return Array.isArray(rows)?rows:[];
 }catch{return[];}
}

function dedupeRows(rows){
 const seen=new Set();
 return rows.filter(row=>{
  const key=String(row?.id||"")+"|"+String(row?.created_at||"")+"|"+String(row?.content||"")+"|"+String(row?.learning_type||row?.type||"");
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 });
}

export async function searchPersistentLearning(query,{limit=8,minScore=0.2}={}){
 const q=String(query||"").trim();
 if(!q)return[];
 const [localRows,remoteRows]=await Promise.all([readLocal(),readSupabase()]);
 const rows=dedupeRows([...localRows,...remoteRows]);
 const seen=new Set();
 return rows.map((row,index)=>{
  const metadata=typeof row?.metadata==="object"?JSON.stringify(row.metadata):String(row?.metadata||"");
  const base=score(q,String(row?.content||""),metadata);
  const finalScore=Math.min(1,base+recencyBoost(row?.created_at)+typeBoost(row));
  const dedupe=normalize(String(row?.content||""));
  return {...row,_score:finalScore,_baseScore:base,_dedupe:dedupe,_index:index};
 }).filter(x=>x._baseScore>=Number(minScore)||Number(x.confidence||0)>=0.9&&x._baseScore>0)
 .sort((a,b)=>b._score-a._score||Number(b.confidence||0)-Number(a.confidence||0)||String(b.created_at||"").localeCompare(String(a.created_at||""))||b._index-a._index)
 .filter(x=>{if(!x._dedupe||seen.has(x._dedupe))return false;seen.add(x._dedupe);return true;})
 .slice(0,Math.max(1,Number(limit)||8))
 .map(({_score,_baseScore,_dedupe,_index,...row})=>({...row,score:Number(_score.toFixed(3))}));
}

export function formatLearningContext(rows,maxChars=6000){
 return (Array.isArray(rows)?rows:[]).map((x,i)=>`[Aprendizado ${i+1}] tipo=${x.learning_type||x.type||"example"} confiança=${Number(x.confidence||0).toFixed(2)} fonte=${x.source||"isaac"}\n${String(x.content||"").slice(0,1200)}`).join("\n\n").slice(0,Math.max(1000,maxChars));
}
