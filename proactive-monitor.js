import { checkUpcomingEvents, markEventProactive, saveProactiveNotification, recentNotes, hasNotification } from "./primoris-capabilities.js";
import { recentConversation } from "./conversation.js";
import { log, logError } from "./logger.js";

const INTERVAL_MS=Math.max(15000,Number(process.env.ISAAC_PROACTIVE_INTERVAL_MS)||60000);
const WINDOW_MINUTES=Math.max(1,Number(process.env.ISAAC_PROACTIVE_WINDOW_MINUTES)||60);
const PROACTIVE_THRESHOLD=Math.max(0,Math.min(100,Number(process.env.ISAAC_PROACTIVE_THRESHOLD)||45));
const MAX_CONTEXT_MESSAGES=Math.max(10,Number(process.env.ISAAC_PROACTIVE_CONTEXT_MESSAGES)||80);

let timer=null;
let running=false;
const topicSeen=new Set();
const DEFAULT_TOPICS=[
  {name:"igreja",keywords:["igreja","culto","missa","domingo","oração","oracao"],question:"Você mencionou a igreja. Esse plano continua de pé? Quer que eu confirme algum detalhe?"},
  {name:"estudos",keywords:["estudo","estudar","prova","trabalho escolar","atividade","escola"],question:"Você mencionou seus estudos. Quer manter esse plano ou precisa organizar alguma etapa?"},
  {name:"viagem",keywords:["viagem","viajar","passagem","hotel","bagagem","turismo"],question:"Você mencionou uma viagem. O plano continua de pé? Há algum detalhe que você quer organizar?"},
  {name:"finanças",keywords:["dinheiro","saldo","gasto","gastei","entrada","dívida","divida","pagar"],question:"Você mencionou finanças. Esse plano continua de pé? Quer revisar o que precisa ser feito?"}
];

function topicConfig(){
  try{
    const raw=process.env.ISAAC_PROACTIVE_TOPICS;
    if(raw){
      const parsed=JSON.parse(raw);
      if(Array.isArray(parsed)&&parsed.length)return parsed;
    }
  }catch(error){logError(error,{route:"topic-config"});}
  // Sem configuração própria, não puxa assunto sozinho (as perguntas automáticas antigas foram desligadas).
  return [];
}

function normalizeTopicText(text){
  return String(text||"").normalize("NFD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase();
}

function topicQuestion(topic,matchedText){
  if(topic.question)return String(topic.question);
  return "Você mencionou "+topic.name+". Esse plano continua de pé? Quer que eu ajude a organizar o próximo passo?";
}

async function scanTopics(){
  const [messages,notes]=await Promise.all([
    recentConversation("default",16,{allSessions:false}),
    recentNotes(30)
  ]);
  const sources=[
    ...messages.map(x=>({id:"msg:"+x.id,text:x.content,createdAt:x.createdAt,kind:"mensagem"})),
    ...notes.map(x=>({id:"note:"+x.id,text:x.text,createdAt:x.createdAt,kind:"nota"}))
  ];
  const topics=topicConfig();
  const found=[];
  for(const topic of topics){
    const keys=(Array.isArray(topic.keywords)?topic.keywords:[]).map(normalizeTopicText).filter(Boolean);
    if(!keys.length)continue;
    const now=Date.now();
    const ranked=sources
      .map(source=>{
        const text=normalizeTopicText(source.text);
        const matches=keys.filter(key=>text.includes(key)).length;
        const ageHours=source.createdAt?Math.max(0,(now-new Date(source.createdAt).getTime())/3600000):999;
        const actionable=/preciso|tenho que|amanha|amanhã|hoje|agora|prazo|urgente|marcar|resolver|fazer|quero|vou/.test(text);
        const score=matches*20+(actionable?30:0)+(ageHours<=6?35:ageHours<=24?20:0);
        return {...source,score};
      })
      .filter(source=>source.score>=45)
      .sort((a,b)=>b.score-a.score);
    const hit=ranked[0];
    if(!hit)continue;
    const fingerprint="topic:"+String(topic.name).toLowerCase()+":"+hit.id;
    found.push({
      id:fingerprint,
      title:"Assunto identificado: "+topic.name,
      message:topicQuestion(topic,hit.text),
      type:"topic",
      topic:String(topic.name),
      sourceId:hit.id,
      sourceKind:hit.kind,
      createdAt:new Date().toISOString(),
      read:false
    });
  }
  return found;
}



function hourOf(date=new Date()){
  return date.getHours()+date.getMinutes()/60;
}

function scoreEvent(event,minutes,now){
  let score=0;
  if(minutes<=1)score+=65;
  else if(minutes<=10)score+=58;
  else if(minutes<=30)score+=48;
  else score+=35;
  const title=normalizeTopicText(event?.title||"");
  if(/prova|consulta|reuniao|reunião|trabalho|viagem|entrevista|prazo|urgente/.test(title))score+=25;
  if(event?.time)score+=5;
  const h=hourOf(now);
  if(h>=22||h<7)score-=10;
  return Math.max(0,Math.min(100,score));
}

function scoreTopic(topic,source,now){
  const text=normalizeTopicText(source?.text||"");
  const keys=(Array.isArray(topic?.keywords)?topic.keywords:[]).map(normalizeTopicText).filter(Boolean);
  const matches=keys.filter(k=>text.includes(k)).length;
  let score=matches?45+Math.min(20,matches*8):0;
  if(source?.kind==="nota")score+=10;
  if(/preciso|tenho que|amanha|amanhã|hoje|agora|prazo|urgente|marcar|resolver|fazer/.test(text))score+=25;
  const h=hourOf(now);
  if(h>=22||h<7)score-=8;
  return Math.max(0,Math.min(100,score));
}

function rankAndFilter(items){
  return items.filter(x=>Number(x.score)>=PROACTIVE_THRESHOLD).sort((a,b)=>b.score-a.score);
}

async function buildProactiveCandidates(now=new Date()){
  const candidates=[];
  const upcoming=await checkUpcomingEvents({now,windowMinutes:WINDOW_MINUTES});
  for(const item of upcoming){
    const score=scoreEvent(item.event,item.minutes,now);
    candidates.push({
      kind:"event",score,event:item.event,minutes:item.minutes,start:item.start
    });
  }
  const [messages,notes]=await Promise.all([
    recentConversation("default",Math.min(MAX_CONTEXT_MESSAGES,24),{allSessions:false}),
    recentNotes(40)
  ]);
  const sources=[
    ...messages.map(x=>({id:"msg:"+x.id,text:x.content,createdAt:x.createdAt,kind:"mensagem"})),
    ...notes.map(x=>({id:"note:"+x.id,text:x.text,createdAt:x.createdAt,kind:"nota"}))
  ];
  for(const topic of topicConfig()){
    const hit=sources.find(source=>scoreTopic(topic,source,now)>=PROACTIVE_THRESHOLD);
    if(hit){
      candidates.push({
        kind:"topic",
        score:scoreTopic(topic,hit,now),
        topic,
        source:hit
      });
    }
  }
  return rankAndFilter(candidates);
}

function proactiveQuestion(event,minutes){
  const title=String(event.title||"esse compromisso").trim();
  if(minutes<=1)return "Seu compromisso de \"" + title + "\" é agora. Você ainda pretende ir?";
  if(minutes<60)return "Seu compromisso de \"" + title + "\" começa em aproximadamente " + minutes + " minutos. Está tudo certo para esse plano?";
  return "Você tem \"" + title + "\" se aproximando. Está tudo certo com esse plano?";
}

export async function checkProactiveTopics(){
  try{
    const found=await scanTopics();
    const fresh=[];
    for(const item of found){
      if(topicSeen.has(item.id))continue;
      if(await hasNotification(item.id)){
        topicSeen.add(item.id);
        continue;
      }
      topicSeen.add(item.id);
      fresh.push(item);
    }
    for(const item of fresh){
      log("PROACTIVE_TOPIC","Tópico identificado",{
        topic:item.topic,
        sourceId:item.sourceId,
        sourceKind:item.sourceKind,
        question:item.message
      });
    }
    return fresh;
  }catch(error){
    logError(error,{route:"topic-monitor"});
    return [];
  }
}

export async function checkProactivePlans(now=new Date()){
  if(running)return [];
  running=true;
  try{
    const candidates=await buildProactiveCandidates(now);
    const generated=[];
    for(const item of candidates){
      if(item.kind==="event"){
        const question=proactiveQuestion(item.event,item.minutes);
        const notification={
          id:"proactive-"+item.event.id+"-"+item.start.toISOString().slice(0,16).replace(/[:T-]/g,""),
          title:"Plano próximo",
          message:question,
          type:"proactive",
          eventId:item.event.id,
          score:item.score,
          proactiveStamp:item.start.toISOString().slice(0,16),
          createdAt:new Date().toISOString(),
          read:false
        };
        generated.push(notification);
        log("PROACTIVE","Intervenção aprovada pelo score",{score:item.score,threshold:PROACTIVE_THRESHOLD,eventId:item.event.id,event:item.event.title,minutes:item.minutes,question});
      }else{
        const topic=item.topic;
        const source=item.source;
        const id="topic:"+String(topic.name).toLowerCase()+":"+source.id;
        if(topicSeen.has(id)||await hasNotification(id))continue;
        topicSeen.add(id);
        const notification={
          id,
          title:"Assunto relevante: "+topic.name,
          message:topicQuestion(topic,source.text),
          type:"topic",
          topic:String(topic.name),
          sourceId:source.id,
          sourceKind:source.kind,
          score:item.score,
          createdAt:new Date().toISOString(),
          read:false
        };
        generated.push(notification);
        log("PROACTIVE_TOPIC","Intervenção aprovada pelo score",{score:item.score,threshold:PROACTIVE_THRESHOLD,topic:topic.name,sourceId:source.id,sourceKind:source.kind,question:notification.message});
      }
    }
    return generated;
  }catch(error){
    logError(error,{route:"proactive-monitor"});
    return [];
  }finally{
    running=false;
  }
}

export function startProactiveMonitor(onQuestion=()=>{}){
  if(timer)return;
  const run=async()=>{
    const questions=await checkProactivePlans(new Date());
    for(const item of questions){
      try{ await saveProactiveNotification(item); if(item.eventId&&item.proactiveStamp) await markEventProactive(item.eventId,item.proactiveStamp); await onQuestion(item); }catch(error){ logError(error,{route:"proactive-callback"}); }
    }
  };
  run();
  timer=setInterval(run,INTERVAL_MS);
  if(typeof timer?.unref==="function")timer.unref();
  log("SYSTEM","Monitor proativo iniciado",{
    intervalMs:INTERVAL_MS,
    windowMinutes:WINDOW_MINUTES
  });
}

export function stopProactiveMonitor(){
  if(timer)clearInterval(timer);
  timer=null;
}
