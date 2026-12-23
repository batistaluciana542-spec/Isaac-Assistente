import { groqModel, groqTune } from "./groq-model.js";
import fs from "node:fs/promises";
import path from "node:path";
import { log, onError } from "./logger.js";

const FILE=process.env.ISAAC_ACTIVE_LEARNING_FILE||path.join(process.cwd(),"active-learning.jsonl");
const MAX_PENDING=Number(process.env.ISAAC_ACTIVE_LEARNING_MAX_PENDING)||200;
const interactions=new Map();

function cleanText(value,max=5000){
 return String(value||"").replace(/\s+/g," ").trim().slice(0,max);
}

export function recordInteraction({requestId,question,sessionId="default"}={}){
 const id=String(requestId||"");
 if(!id)return;
 interactions.set(id,{
  requestId:id,
  question:cleanText(question),
  sessionId:String(sessionId),
  createdAt:new Date().toISOString()
 });
 if(interactions.size>MAX_PENDING){
  const first=interactions.keys().next().value;
  interactions.delete(first);
 }
}

async function appendCandidate(candidate){
 const line=JSON.stringify(candidate)+"\n";
 await fs.appendFile(FILE,line,"utf8");
}

function buildFallbackExample(item,error){
 return {
  messages:[
   {role:"system",content:"Você é o interpretador de intenções do Isaac. Converta linguagem natural em uma ação estruturada. Não invente execução."},
   {role:"user",content:item.question},
   {role:"assistant",content:JSON.stringify({
    intent:"CORRIGIR_ERRO",
    error:cleanText(error?.message||"falha registrada",600)
   })}
  ]
 };
}

async function generateCandidate(item,error){
 const key=process.env.GROQ_API_KEY;
 if(!key)return buildFallbackExample(item,error);
 try{
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
   const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
    method:"POST",
    headers:{
     "Content-Type":"application/json",
     "Authorization":"Bearer "+key
    },
    body:JSON.stringify(groqTune({
     
     temperature:0.1,
     max_tokens:350,
     messages:[
      {
       role:"system",
       content:'Você é um curador de dados de treino. Analise uma interação que terminou em erro. Gere UM exemplo de treino corrigido para o Isaac. Não invente fatos sobre a execução. Preserve a intenção do usuário e produza uma resposta estruturada plausível. Retorne somente JSON válido no formato {"intent":"...","title":"...","date":"...","time":"...","amount":null,"query":"..."}. Omita campos que não se aplicarem.'
      },
      {
       role:"user",
       content:"Mensagem do usuário: "+item.question+"\nFalha registrada: "+cleanText(error?.message||"falha",1200)
      }
     ]
    })),
    signal:controller.signal
   });
   if(!r.ok)return buildFallbackExample(item,error);
   const data=await r.json();
   const raw=String(data?.choices?.[0]?.message?.content||"").trim();
   const match=raw.match(/\{[\s\S]*\}/);
   if(!match)return buildFallbackExample(item,error);
   const parsed=JSON.parse(match[0]);
   return {
    messages:[
     {role:"system",content:"Você é o interpretador de intenções do Isaac. Converta linguagem natural em uma ação estruturada. Não invente execução."},
     {role:"user",content:item.question},
     {role:"assistant",content:JSON.stringify(parsed)}
    ]
   };
  }finally{clearTimeout(timer);}
 }catch{return buildFallbackExample(item,error);}
}

export async function handleLoggedError(error,meta={}){
 const requestId=String(meta?.requestId||"");
 const item=interactions.get(requestId);
 if(!item)return null;
 interactions.delete(requestId);
 const candidate={
  id:"al-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,8),
  status:"pending_review",
  createdAt:new Date().toISOString(),
  requestId:item.requestId,
  sessionId:item.sessionId,
  question:item.question,
  error:{
   message:cleanText(error?.message||"Erro",1500),
   code:error?.code||null,
   status:error?.status||null
  },
  training:await generateCandidate(item,error)
 };
 await appendCandidate(candidate);
 log("LEARNING","Falha convertida em exemplo candidato para revisão",{
  requestId,
  learningId:candidate.id,
  status:candidate.status
 });
 return candidate;
}

export async function listActiveLearning(limit=50){
 try{
  const text=await fs.readFile(FILE,"utf8");
  return text.split("\n").filter(Boolean).slice(-Math.max(1,Number(limit)||50)).map(x=>{
   try{return JSON.parse(x);}catch{return null;}
  }).filter(Boolean);
 }catch{return [];}
}

export async function approveActiveLearning(id){
 const target=String(id||"");
 if(!target)return null;
 let items=await listActiveLearning(500);
 const item=items.find(x=>x.id===target);
 if(!item)return null;
 item.status="approved";
 item.approvedAt=new Date().toISOString();
 await fs.writeFile(FILE,items.map(x=>JSON.stringify(x)).join("\n")+"\n","utf8");
 const approvedFile=process.env.ISAAC_APPROVED_TRAINING_FILE||path.join(process.cwd(),"training","active-learning-approved.jsonl");
 await fs.appendFile(approvedFile,JSON.stringify(item.training)+"\n","utf8");
 log("LEARNING","Exemplo aprovado para próximo ciclo de treino",{learningId:target});
 return item;
}

onError((error,meta)=>handleLoggedError(error,meta));
