import { checkUpcomingEvents, markEventProactive, saveProactiveNotification, recentNotes, hasNotification } from "./primoris-capabilities.js";
import { recentConversation } from "./conversation.js";
import { log, logError } from "./logger.js";

const INTERVAL_MS=Math.max(15000,Number(process.env.ISAAC_PROACTIVE_INTERVAL_MS)||60000);
const WINDOW_MINUTES=Math.max(1,Number(process.env.ISAAC_PROACTIVE_WINDOW_MINUTES)||60);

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
  return DEFAULT_TOPICS;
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
    recentConversation("default",40,{allSessions:true}),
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
    const hit=sources.find(source=>{
      const text=normalizeTopicText(source.text);
      return keys.some(key=>text.includes(key));
    });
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
    const upcoming=await checkUpcomingEvents({now,windowMinutes:WINDOW_MINUTES});
    const generated=[];
    for(const item of upcoming){
      const question=proactiveQuestion(item.event,item.minutes);
      const notification={
        id:"proactive-"+item.event.id+"-"+item.start.toISOString().slice(0,16).replace(/[:T-]/g,""),
        title:"Plano próximo",
        message:question,
        type:"proactive",
        eventId:item.event.id,
        createdAt:new Date().toISOString(),
        read:false
      };
      await markEventProactive(item.event.id,item.start.toISOString().slice(0,16));
      generated.push(notification);
      log("PROACTIVE","Plano próximo identificado",{
        eventId:item.event.id,
        event:item.event.title,
        startsAt:item.start.toISOString(),
        minutes:item.minutes,
        question
      });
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
    const topics=await checkProactiveTopics();
    for(const item of [...questions,...topics]){
      try{ await saveProactiveNotification(item); await onQuestion(item); }catch(error){ logError(error,{route:"proactive-callback"}); }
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
