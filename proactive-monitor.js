import { checkUpcomingEvents, markEventProactive, saveProactiveNotification } from "./primoris-capabilities.js";
import { log, logError } from "./logger.js";

const INTERVAL_MS=Math.max(15000,Number(process.env.ISAAC_PROACTIVE_INTERVAL_MS)||60000);
const WINDOW_MINUTES=Math.max(1,Number(process.env.ISAAC_PROACTIVE_WINDOW_MINUTES)||60);

let timer=null;
let running=false;

function proactiveQuestion(event,minutes){
  const title=String(event.title||"esse compromisso").trim();
  if(minutes<=1)return "Seu compromisso de \"" + title + "\" é agora. Você ainda pretende ir?";
  if(minutes<60)return "Seu compromisso de \"" + title + "\" começa em aproximadamente " + minutes + " minutos. Está tudo certo para esse plano?";
  return "Você tem \"" + title + "\" se aproximando. Está tudo certo com esse plano?";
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
    for(const item of questions){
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
