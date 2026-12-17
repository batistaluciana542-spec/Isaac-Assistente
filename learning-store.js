import fs from "node:fs/promises";
import path from "node:path";
const LOCAL_FILE=process.env.ISAAC_LEARNING_FILE||path.join(process.cwd(),"isaac-learning-store.json");
let queue=Promise.resolve();
function localEnabled(){return String(process.env.ISAAC_PERSIST_LOCAL||"true").toLowerCase()!=="false";}
function supabaseConfigured(){return !!String(process.env.SUPABASE_URL||"").trim()&&!!String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_KEY||"").trim();}
function supabaseBase(){return String(process.env.SUPABASE_URL||"").trim().replace(/\/$/,"");}
function supabaseKey(){return String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_KEY||"").trim();}
async function localAppend(table,row){
 if(!localEnabled())return;
 queue=queue.then(async()=>{
  let db={conversations:[],learning:[]};
  try{db=JSON.parse(await fs.readFile(LOCAL_FILE,"utf8"));}catch{}
  db.conversations=Array.isArray(db.conversations)?db.conversations:[];
  db.learning=Array.isArray(db.learning)?db.learning:[];
  if(table==="conversations")db.conversations.push(row);else db.learning.push(row);
  db.conversations=db.conversations.slice(-10000);
  db.learning=db.learning.slice(-5000);
  const tmp=LOCAL_FILE+".tmp";
  await fs.writeFile(tmp,JSON.stringify(db,null,2),"utf8");
  await fs.rename(tmp,LOCAL_FILE);
 }).catch(()=>{});
 return queue;
}
async function supabaseInsert(table,row){
 if(!supabaseConfigured())return false;
 try{
  const response=await fetch(supabaseBase()+"/rest/v1/"+table,{
   method:"POST",
   headers:{apikey:supabaseKey(),Authorization:"Bearer "+supabaseKey(),"Content-Type":"application/json","Prefer":"return=minimal"},
   body:JSON.stringify(row),
   signal:AbortSignal.timeout(10000)
  });
  return response.ok;
 }catch{return false;}
}
async function fetchSupabaseTable(table,limit){
 if(!supabaseConfigured())return null;
 try{
  const url=supabaseBase()+"/rest/v1/"+table+"?select=*&order=created_at.desc&limit="+encodeURIComponent(Math.max(1,Number(limit)||1000));
  const response=await fetch(url,{headers:{apikey:supabaseKey(),Authorization:"Bearer "+supabaseKey()},signal:AbortSignal.timeout(10000)});
  if(!response.ok)return null;
  const rows=await response.json();
  return Array.isArray(rows)?rows:[];
 }catch{return null;}
}
function mergeRows(localRows,remoteRows,keyFields){
 const all=[...(Array.isArray(localRows)?localRows:[]),...(Array.isArray(remoteRows)?remoteRows:[])];
 const seen=new Set();
 return all.filter(row=>{
  const key=keyFields.map(k=>String(row?.[k]??"")).join("|");
  if(seen.has(key))return false;
  seen.add(key);
  return true;
 });
}
export function persistenceInfo(){return{local:localEnabled(),supabase:supabaseConfigured(),localFile:LOCAL_FILE,storage:"local + supabase",exportMergesSources:true};}
export async function exportPersistenceData({limitConversations=10000,limitLearning=5000}={}){ 
 const out={exportedAt:new Date().toISOString(),source:{local:localEnabled(),supabase:supabaseConfigured()},conversations:[],learning:[]};
 try{
  const raw=JSON.parse(await fs.readFile(LOCAL_FILE,"utf8"));
  out.conversations=Array.isArray(raw?.conversations)?raw.conversations.slice(-Math.max(1,Number(limitConversations)||10000)):[]; 
  out.learning=Array.isArray(raw?.learning)?raw.learning.slice(-Math.max(1,Number(limitLearning)||5000)):[];
 }catch{}
 // O histórico principal do Isaac fica em isaac-conversations.json.
 // O export anterior olhava apenas o learning-store e por isso podia gerar
 // um backup com 0 conversas mesmo quando o histórico real existia.
 try{
  const raw=JSON.parse(await fs.readFile(CONVERSATION_FILE,"utf8"));
  const nativeMessages=Array.isArray(raw?.messages)?raw.messages:[];
  const nativeRows=nativeMessages.map(m=>({
   session_id:String(m?.sessionId||"default"),
   role:String(m?.role||"system"),
   source:"isaac",
   content:String(m?.content||""),
   metadata:m?.meta&&typeof m.meta==="object"?m.meta:{},
   created_at:String(m?.createdAt||"")
  })).filter(x=>x.content);
  out.conversations=mergeRows(out.conversations,nativeRows,["session_id","role","source","content","created_at"]).slice(-Math.max(1,Number(limitConversations)||10000));
 }catch{}
 // Os aprendizados principais também podem estar no memory.json. Incluí-los
 // no backup evita perder regras/correções só porque o learning-store está vazio.
 try{
  const raw=JSON.parse(await fs.readFile(MEMORY_FILE,"utf8"));
  const memoryRows=[];
  for(const item of Array.isArray(raw?.examples)?raw.examples:[]){
   const content=String(item?.output||item?.content||"").trim();
   if(content)memoryRows.push({session_id:"memory",learning_type:"example",content,source:String(item?.source||"isaac"),confidence:Number(item?.score??item?.confidence)||0,metadata:{input:String(item?.input||"")},created_at:String(item?.createdAt||"")});
  }
  for(const item of Array.isArray(raw?.corrections)?raw.corrections:[]){
   const content=String(item?.text||item?.content||item||"").trim();
   if(content)memoryRows.push({session_id:"memory",learning_type:"correction",content,source:String(item?.source||"isaac"),confidence:Number(item?.confidence)||0,metadata:{},created_at:String(item?.createdAt||"")});
  }
  out.learning=mergeRows(out.learning,memoryRows,["session_id","learning_type","source","content","created_at"]).slice(-Math.max(1,Number(limitLearning)||5000));
 }catch{}
 if(supabaseConfigured()){
  const [remoteConversations,remoteLearning]=await Promise.all([
   fetchSupabaseTable("isaac_conversations",limitConversations),
   fetchSupabaseTable("isaac_learning",limitLearning)
  ]);
  if(remoteConversations)out.conversations=mergeRows(out.conversations,remoteConversations,["session_id","role","source","content","created_at"]).slice(-Math.max(1,Number(limitConversations)||10000));
  if(remoteLearning)out.learning=mergeRows(out.learning,remoteLearning,["session_id","learning_type","source","content","created_at"]).slice(-Math.max(1,Number(limitLearning)||5000));
 }
 out.counts={conversations:out.conversations.length,learning:out.learning.length,total:out.conversations.length+out.learning.length};
 return out;
}

export async function persistConversation({sessionId="default",role,source="isaac",content="",meta={}}={}){
 const row={session_id:String(sessionId),role:String(role||"system"),source:String(source||"isaac"),content:String(content||""),metadata:meta&&typeof meta==="object"?meta:{}};
 await localAppend("conversations",{...row,created_at:new Date().toISOString()});
 await supabaseInsert("isaac_conversations",row);
 return row;
}
export async function persistLearning({sessionId="default",type="example",content="",source="grok",confidence=0,metadata={}}={}){
 const row={session_id:String(sessionId),learning_type:String(type||"example"),content:String(content||""),source:String(source||"grok"),confidence:Number(confidence)||0,metadata:metadata&&typeof metadata==="object"?metadata:{}};
 await localAppend("learning",{...row,created_at:new Date().toISOString()});
 await supabaseInsert("isaac_learning",row);
 return row;
}
