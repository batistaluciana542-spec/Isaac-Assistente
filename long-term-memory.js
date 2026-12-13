import { similarity } from "./brain.js";
import { understandWithLlama } from "./llama-understanding.js";

const MAX_ITEMS=100;

function normalizeText(s){return String(s||"").replace(/\s+/g," ").trim();}

function cleanJson(text){
  const s=String(text||"").trim();
  try{return JSON.parse(s)}catch{}
  const m=s.match(/\{[\s\S]*\}/);
  if(!m)return null;
  try{return JSON.parse(m[0])}catch{return null}
}

export function ensureLongTermMemory(memory){
  memory.longTerm=memory.longTerm||{summaries:[],preferences:[],profile:{},lastProcessed:0};
  if(!Array.isArray(memory.longTerm.summaries))memory.longTerm.summaries=[];
  if(!Array.isArray(memory.longTerm.preferences))memory.longTerm.preferences=[];
  memory.longTerm.profile=memory.longTerm.profile||{};
  memory.longTerm.lastProcessed=Number(memory.longTerm.lastProcessed||0);
  return memory;
}

export async function updateLongTermMemory(memory,messages){
  ensureLongTermMemory(memory);
  const useful=(messages||[]).filter(x=>x?.content&&String(x.content).trim());
  if(useful.length<4)return memory;

  const chunk=useful.slice(-20).map(x=>x.role+": "+normalizeText(x.content)).join("\n").slice(0,9000);
  if(chunk.length<120)return memory;

  const parsed=await understandWithLlama(
    "Analise a conversa abaixo para memória de longo prazo. Extraia APENAS informações estáveis ou úteis em sessões futuras: preferências explícitas do usuário, nome/apelido que ele escolheu, preferências de interface, formas de comunicação, projetos persistentes, objetivos e regras que ele pediu para manter. NÃO salve senhas, chaves, tokens, endereços exatos, dados financeiros específicos, informações sensíveis, ou fatos passageiros. Não invente nada. Retorne JSON: {\"summary\":\"...\",\"preferences\":[\"...\"],\"profile\":{}}.\n\nCONVERSA:\n"+chunk
  );

  const data=parsed&&typeof parsed==="object"?parsed:cleanJson(parsed);
  if(!data)return memory;

  const summary=normalizeText(data.summary);
  if(summary){
    const item={id:Date.now(),summary,createdAt:new Date().toISOString()};
    memory.longTerm.summaries.unshift(item);
    memory.longTerm.summaries=memory.longTerm.summaries.slice(0,30);
  }

  const prefs=Array.isArray(data.preferences)?data.preferences:[];
  for(const p of prefs){
    const text=normalizeText(p);
    if(!text||text.length<5)continue;
    const exists=memory.longTerm.preferences.find(x=>similarity(text,x.text)>.82);
    if(!exists)memory.longTerm.preferences.unshift({text,createdAt:new Date().toISOString()});
  }
  memory.longTerm.preferences=memory.longTerm.preferences.slice(0,80);

  if(data.profile&&typeof data.profile==="object"){
    for(const [k,v] of Object.entries(data.profile)){
      if(typeof v==="string"&&v.trim())memory.longTerm.profile[k]=v.trim();
    }
  }
  memory.longTerm.lastProcessed=Date.now();
  return memory;
}

export function relevantLongTermMemory(memory,question,limit=6){
  ensureLongTermMemory(memory);
  const q=normalizeText(question);
  const candidates=[
    ...memory.longTerm.preferences.map(x=>({kind:"preference",text:x.text,createdAt:x.createdAt})),
    ...memory.longTerm.summaries.map(x=>({kind:"summary",text:x.summary,createdAt:x.createdAt}))
  ];
  return candidates
    .map(x=>({...x,score:similarity(q,x.text)}))
    .filter(x=>x.score>=.12)
    .sort((a,b)=>b.score-a.score)
    .slice(0,limit);
}

export function formatLongTermMemory(items){
  if(!items?.length)return "";
  return items.map(x=>"["+x.kind+"] "+x.text).join("\n");
}
