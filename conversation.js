import fs from "node:fs/promises";
import path from "node:path";

const FILE=process.env.ISAAC_CONVERSATION_FILE||path.join(process.cwd(),"isaac-conversations.json");
const DEFAULT={version:1,messages:[],sessions:{}};
let memoryPromise=null;
let queue=Promise.resolve();

async function load(){
  try{
    const data=JSON.parse(await fs.readFile(FILE,"utf8"));
    return {
      ...DEFAULT,...data,
      messages:Array.isArray(data.messages)?data.messages:[],
      sessions:data.sessions&&typeof data.sessions==="object"?data.sessions:{}
    };
  }catch{return structuredClone(DEFAULT);}
}
async function get(){if(!memoryPromise)memoryPromise=load();return memoryPromise;}
export async function addMessage({sessionId="default",role,content,meta={}}){
  if(!["user","assistant","system"].includes(role))throw Error("Papel de mensagem inválido.");
  const db=await get();
  const message={
    id:crypto.randomUUID(),
    sessionId:String(sessionId),
    role,
    content:String(content||""),
    meta:meta&&typeof meta==="object"?meta:{},
    createdAt:new Date().toISOString()
  };
  db.messages.push(message);
  db.sessions[message.sessionId]=(db.sessions[message.sessionId]||0)+1;
  memoryPromise=Promise.resolve(db);
  save(db);
  return message;
}
export async function searchConversation(query,{sessionId,limit=12}={}){
  const db=await get();
  const words=String(query||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").match(/[a-z0-9]+/g)||[];
  if(!words.length)return[];
  const candidates=db.messages.filter(m=>!sessionId||m.sessionId===sessionId);
  return candidates.map(m=>{
    const text=m.content.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
    let hits=0;for(const w of words)if(text.includes(w))hits++;
    return{...m,_score:hits/words.length};
  }).filter(m=>m._score>0).sort((a,b)=>b._score-a._score||b.createdAt.localeCompare(a.createdAt)).slice(0,limit);
}
export async function recentConversation(sessionId="default",limit=30){
  const db=await get();
  return db.messages.filter(m=>m.sessionId===sessionId).slice(-limit);
}
export async function conversationStats(){
  const db=await get();
  const byRole={user:0,assistant:0,system:0};
  for(const m of db.messages)if(byRole[m.role]!==undefined)byRole[m.role]++;
  return{messages:db.messages.length,sessions:Object.keys(db.sessions).length,byRole};
}
function save(db){
  queue=queue.then(async()=>{
    const tmp=FILE+".tmp";
    await fs.writeFile(tmp,JSON.stringify(db,null,2),"utf8");
    await fs.rename(tmp,FILE);
  }).catch(()=>{});
  return queue;
}