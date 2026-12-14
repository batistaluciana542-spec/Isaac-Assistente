import { persistConversation } from "./learning-store.js";
import fs from "node:fs/promises";
import path from "node:path";

const FILE=process.env.ISAAC_CONVERSATION_FILE||path.join(process.cwd(),"isaac-conversations.json");
const DEFAULT={version:2,messages:[],sessions:{}};
let memoryPromise=null;
let queue=Promise.resolve();

function normalize(s){return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");}
function words(s){return normalize(s).match(/[a-z0-9]{2,}/g)||[];}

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
  persistConversation({sessionId:message.sessionId,role:message.role,source:"isaac",content:message.content,meta:message.meta}).catch(()=>{});
  return message;
}

export async function searchConversation(query,{sessionId,limit=12,allSessions=false}={}){
  const db=await get();
  const queryWords=[...new Set(words(query))];
  if(!queryWords.length)return[];
  const candidates=allSessions||!sessionId?db.messages:db.messages.filter(m=>m.sessionId===String(sessionId));
  return candidates.map(m=>{
    const text=normalize(m.content);
    let hits=0;
    for(const w of queryWords)if(text.includes(w))hits++;
    const exact=normalize(m.content).includes(normalize(query))?0.35:0;
    return{...m,_score:Math.min(1,hits/queryWords.length+exact)};
  }).filter(m=>m._score>0).sort((a,b)=>b._score-a._score||b.createdAt.localeCompare(a.createdAt)).slice(0,limit);
}


function estimateTokens(text){
  const s=String(text||"");
  if(!s)return 0;
  return Math.max(1,Math.ceil(s.length/4));
}

export function trimHistoryToTokenLimit(messages,newQuestion="",limit=500){
  const max=Math.max(1,Number(limit)||500);
  const history=Array.isArray(messages)?messages.map(m=>({...m,content:String(m.content||"")})):[];
  const question=String(newQuestion||"");
  const questionTokens=estimateTokens(question);
  let kept=[...history];
  let total=questionTokens+kept.reduce((sum,m)=>sum+estimateTokens(m.role+": "+m.content),0);

  while(kept.length && total>max){
    const removed=kept.shift();
    total-=estimateTokens(removed.role+": "+removed.content);
  }

  return {
    messages:kept,
    newQuestion:question,
    estimatedTokens:total,
    limit:max,
    removedMessages:history.length-kept.length,
    withinLimit:total<=max,
    questionTokens
  };
}

export async function recentConversation(sessionId="default",limit=30,{allSessions=false}={}){
  const db=await get();
  const list=allSessions?db.messages:db.messages.filter(m=>m.sessionId===String(sessionId));
  return list.slice(-limit);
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
