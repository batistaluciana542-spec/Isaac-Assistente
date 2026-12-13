import { executeRegisteredTool, toolCatalog } from "./tool-registry.js";
import { withRetry, httpError } from "./resilience.js";

const MAX_STEPS = Math.max(1, Math.min(Number(process.env.ISAAC_AGENT_MAX_STEPS)||5, 8));
const MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
const MAX_ATTEMPTS_PER_STEP=Math.max(1,Math.min(Number(process.env.ISAAC_AGENT_MAX_ATTEMPTS_PER_STEP)||2,5));
const CRITICAL_TOOLS=new Set(["primoris"]);
const agentTelemetry=[];
const MAX_TELEMETRY=Number(process.env.ISAAC_AGENT_TELEMETRY_MAX)||300;
function telemetry(event,meta={}){
  const item={id:"agent-"+Date.now()+"-"+Math.random().toString(36).slice(2,8),at:new Date().toISOString(),event,...meta};
  agentTelemetry.push(item);
  if(agentTelemetry.length>MAX_TELEMETRY)agentTelemetry.splice(0,agentTelemetry.length-MAX_TELEMETRY);
  return item;
}
export function getAgentTelemetry(limit=100){
  const n=Math.max(1,Math.min(Number(limit)||100,MAX_TELEMETRY));
  return agentTelemetry.slice(-n);
}
export function clearAgentTelemetry(){agentTelemetry.length=0;}

function jsonExtract(text){
  const s=String(text||"").trim();
  try{return JSON.parse(s)}catch{}
  const m=s.match(/\{[\s\S]*\}/);
  if(!m)return null;
  try{return JSON.parse(m[0])}catch{return null}
}

async function llmAgent(prompt){
  const key=process.env.GROQ_API_KEY;
  if(!key)return null;
  return withRetry(async(signal)=>{
    const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
      method:"POST",
      headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
      signal,
      body:JSON.stringify({
        model:MODEL,
        temperature:0.1,
        max_tokens:500,
        messages:[
          {role:"system",content:[
            "Você é o planejador do agente autônomo Isaac.",
            "REGRA DE IDIOMA: responda SEMPRE em português do Brasil (pt-BR), mesmo que ferramentas, fontes ou contexto estejam em inglês. O campo answer deve ser exclusivamente pt-BR. Nunca responda em inglês.",
            "Transforme um objetivo do usuário em passos executáveis.",
            "Use raciocínio, lógica e contexto. Não imite estilo.",
            "Não revele cadeia de pensamento. Retorne somente um plano estruturado em JSON.",
            "Ferramentas disponíveis:\n"+toolCatalog()+"\nweb: pesquisa na internet e retorna fontes.",
            "Cada passo deve ter: tool, command, goal. tool deve ser primoris, calculator ou web.",
            "O objetivo deve ser dividido em etapas sequenciais. Só avance quando a etapa anterior estiver validada.",
            "Nunca entre em loop: cada etapa tem no máximo "+MAX_ATTEMPTS_PER_STEP+" tentativas. Se falhar, pare ou peça informação.",
            "Ações críticas exigem ponto de parada obrigatório e confirmação explícita antes da execução.",
            "Nunca invente dados ausentes. Se uma ação exigir informação essencial que não existe, marque command como PEDIR_INFORMACAO.",
            "Priorize ações reversíveis e confirme fatos de pesquisa antes de registrar algo baseado neles.",
            "Depois de observar resultados, escolha o próximo passo ou finalize.",
            "Quando finalizar, escreva uma resposta curta, direta e sem introduções. Foque apenas no essencial. Evite repetir o que já foi informado.",
            "Formato: {done:boolean, answer:string, steps:[{tool:string,command:string,goal:string}]}"
          ].join("\n")},
          {role:"user",content:prompt}
        ]
      })
    });
    if(!r.ok){
      let detail="";
      try{detail=await r.text()}catch{}
      throw httpError(r.status,"Agente Llama HTTP "+r.status,{detail:detail.slice(0,500)});
    }
    const j=await r.json();
    return jsonExtract(j?.choices?.[0]?.message?.content);
  },{retries:2,timeout:15000,baseDelay:600});
}

function isCriticalStep(step){
  const command=String(step?.command||"").toLowerCase();
  return CRITICAL_TOOLS.has(String(step?.tool||"").toLowerCase()) && /apagar|excluir|deletar|remover|transferir|pagar|registrar.*d[ií]vida|registrar.*gasto|registrar.*entrada/.test(command);
}

function stopPoint(step,result,verification){
  if(!isCriticalStep(step))return {required:false,approved:true,reason:""};
  const explicit=String(step?.command||"").match(/(?:confirmado|confirma(?:do)?|autoriza(?:do)?|pode executar)/i);
  if(!explicit)return {required:true,approved:false,reason:"Ação crítica exige confirmação explícita antes da execução."};
  if(!verification?.verified)return {required:true,approved:false,reason:"Ação crítica não apresentou evidência suficiente de sucesso."};
  return {required:true,approved:true,reason:"Ponto de parada crítico validado."};
}

async function structuredPlan({question,context}) {
  if(!process.env.GROQ_API_KEY)return null;
  const prompt=[
    'Você é o módulo de raciocínio estruturado do Isaac.',
    'Crie somente um plano operacional resumido e verificável. Não revele cadeia de pensamento privada.',
    'Identifique objetivo, restrições, informações ausentes, dependências, riscos e validação de cada etapa.',
    'Não invente informações. Ações críticas devem exigir confirmação.',
    JSON.stringify({objective:question,context:String(context||'').slice(0,4500)}),
    'Retorne somente JSON com goal, constraints, missing_information, steps, critical_points e preflight.'
  ].join('\n');
  try{
    const v=await llmAgent(prompt);
    if(!v||typeof v!=='object')return null;
    v.constraints=Array.isArray(v.constraints)?v.constraints.slice(0,8).map(String):[];
    v.missing_information=Array.isArray(v.missing_information)?v.missing_information.slice(0,8).map(String):[];
    v.steps=Array.isArray(v.steps)?v.steps.slice(0,MAX_STEPS):[];
    v.critical_points=Array.isArray(v.critical_points)?v.critical_points.slice(0,8).map(String):[];
    return v;
  }catch{return null}
}
function isComplex(q){
  const n=String(q||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const multi=/\b(e depois|depois|em seguida|então|entao|também|tambem|primeiro|por fim|e cria|e marque|e salva|e anota|e registra|e pesquisa|e procura|compare|pesquise.*e|procure.*e)\b/.test(n);
  const long=n.split(/\s+/).length>=18;
  return multi||long;
}

async function webSearch(query){
  const q=encodeURIComponent(query);
  const urls=[
    "https://html.duckduckgo.com/html/?q="+q,
    "https://www.google.com/search?q="+q+"&hl=pt-BR"
  ];
  const results=[];
  for(const target of urls){
    try{
      const batch=await withRetry(async(signal)=>{
        const r=await fetch(target,{headers:{"User-Agent":"Mozilla/5.0 (compatible; IsaacAgent/1.0)"},signal});
        if(!r.ok)throw httpError(r.status,"Pesquisa HTTP "+r.status);
        const html=await r.text();
        const out=[],re=/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m;
        while((m=re.exec(html))&&out.length<8){
          let url=m[1];
          try{
            const u=new URL(url,"https://www.google.com");
            url=u.searchParams.get("uddg")||u.searchParams.get("q")||url;
            if(url.startsWith("//"))url="https:"+url;
          }catch{}
          const title=String(m[2]||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
          if(/^https?:\/\//i.test(url)&&title.length>3&&!/google\.com|duckduckgo\.com/i.test(url)){
            if(!out.some(x=>x.url===url))out.push({title:title.slice(0,180),url});
          }
        }
        return out;
      },{retries:1,timeout:7000,baseDelay:400});
      results.push(...batch);
    }catch{}
  }
  return results.slice(0,12);
}

async function reflectOnAnswer({question,answer,observations}){
  const key=process.env.GROQ_API_KEY;
  const fallback={approved:Boolean(answer),revised_answer:String(answer||"").trim(),issues:[]};
  if(!key||!answer)return fallback;
  const prompt=[
    "Você é a etapa final de autocrítica do agente autônomo Isaac.",
    "Revise a resposta proposta antes que ela seja entregue ao usuário.",
    "Cheque coerência, contexto, aderência ao pedido e se a resposta afirma apenas coisas sustentadas pelos resultados observados.",
    "Se houver erro, informação faltante ou conclusão incoerente, corrija a resposta.",
    "Não invente fatos e não revele cadeia de pensamento.",
    "Retorne somente JSON válido no formato: {approved:boolean,revised_answer:string,issues:string[]}",
    JSON.stringify({question,answer,observations:observations.slice(-8)})
  ].join("\\n");
  try{
    const v=await withRetry(async(signal)=>{
      const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
        method:"POST",
        headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
        signal,
        body:JSON.stringify({
          model:MODEL,
          temperature:0.05,
          max_tokens:350,
          messages:[
            {role:"system",content:"Faça apenas uma revisão final objetiva. Não revele raciocínio interno. Retorne somente JSON. A resposta revisada deve estar exclusivamente em português brasileiro (pt-BR), mesmo que observações ou fontes estejam em inglês."},
            {role:"user",content:prompt}
          ]
        })
      });
      if(!r.ok){
        let detail="";try{detail=await r.text()}catch{}
        throw httpError(r.status,"Reflexão HTTP "+r.status,{detail:detail.slice(0,500)});
      }
      const j=await r.json();
      return jsonExtract(j?.choices?.[0]?.message?.content);
    },{retries:1,timeout:12000,baseDelay:500});
    if(v&&typeof v==="object"){
      const revised=String(v.revised_answer||answer).trim();
      return {
        approved:Boolean(v.approved),
        revised_answer:revised||String(answer).trim(),
        issues:Array.isArray(v.issues)?v.issues.map(x=>String(x)).slice(0,5):[]
      };
    }
  }catch{}
  return fallback;
}

async function verifyStep({question,step,result,observations}){
  const key=process.env.GROQ_API_KEY;
  if(!key)return {verified:result.ok,confidence:result.ok?0.7:0.1,reason:result.ok?"Ferramenta confirmou execução.":"Ferramenta não confirmou execução."};
  const prompt=[
    "Você é o verificador do agente autônomo Isaac.",
    "Avalie SOMENTE se o resultado observado cumpriu a submeta.",
    "Não revele cadeia de pensamento. Retorne apenas JSON.",
    "Não confunda resposta textual com execução real. Para ações, procure evidência de sucesso no resultado.",
    "Se faltarem evidências, marque verified=false e explique objetivamente.",
    "Não fique hesitando: decida em uma única avaliação.",
    JSON.stringify({question,step,result:{ok:result.ok,answer:result.answer,result:result.result},previous:observations.slice(-4)})
  ].join("\n");
  try{
    const v=await llmAgent(prompt);
    if(v&&typeof v==="object")return {
      verified:Boolean(v.verified),
      confidence:Math.max(0,Math.min(1,Number(v.confidence)||0)),
      reason:String(v.reason||"")
    };
  }catch{}
  return {verified:Boolean(result.ok),confidence:result.ok?0.5:0.1,reason:"Fallback pela confirmação da ferramenta."};
}

async function executeStep(step){
  const tool=String(step?.tool||"").toLowerCase();
  const command=String(step?.command||"").trim();
  if(!command||command==="PEDIR_INFORMACAO")return {ok:false,tool,command,answer:"Faltam informações essenciais para executar este passo."};

  if(tool==="calculator"||tool==="primoris") return executeRegisteredTool(tool,command);

  if(tool==="web"){
    const results=await webSearch(command);
    return {ok:results.length>0,tool,command,result:results,answer:results.length?results.map((x,i)=>(i+1)+". "+x.title+" — "+x.url).join("\n"):"Não encontrei resultados utilizáveis."};
  }

  return {ok:false,tool,command,answer:"Ferramenta desconhecida."};
}

export async function runAutonomousAgent({question,context="",progress=()=>{}}){
  const q=String(question||"").trim();
  if(!q||!process.env.GROQ_API_KEY||!isComplex(q))return null;

  const observations=[];
  let finalAnswer="";
  const runId="run-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,8);
  telemetry("agent.started",{runId,question:q.slice(0,500),maxSteps:MAX_STEPS,maxAttemptsPerStep:MAX_ATTEMPTS_PER_STEP});
  progress("raciocinio","Preparando plano estruturado");
  telemetry("reasoning.plan_started",{runId});
  const structured=await structuredPlan({question:q,context});
  if(structured){
    telemetry("reasoning.plan_created",{runId,goal:String(structured.goal||q).slice(0,300),constraints:structured.constraints,missingInformation:structured.missing_information,steps:structured.steps.length,criticalPoints:structured.critical_points});
    if(structured.preflight?.ready===false){
      const reason=String(structured.preflight?.reason||"Pré-validação bloqueou a execução.");
      telemetry("reasoning.preflight_blocked",{runId,reason});
      return {answer:reason,provider:"Llama Agent",engine:"Isaac Autonomous Agent",agent:{autonomous:true,blocked:true,reason,trace:[]}};
    }
    telemetry("reasoning.preflight_passed",{runId});
  }else{
    telemetry("reasoning.plan_failed",{runId,reason:"Plano estruturado indisponível; usando planejamento operacional padrão."});
  }

  for(let stepNo=0;stepNo<MAX_STEPS;stepNo++){
    progress("agente","Planejando etapa "+(stepNo+1));
    telemetry("planning.started",{step:stepNo+1});
    const prompt=[
      "OBJETIVO DO USUÁRIO:",
      q,
      "",
      "CONTEXTO RECENTE:",
      String(context||"").slice(0,4500),
      "",
      "PLANO ESTRUTURADO PRÉVIO:",
      JSON.stringify(structured||{}).slice(0,7000),
      "",
      "OBSERVAÇÕES DAS ETAPAS ANTERIORES:",
      JSON.stringify(observations.slice(-6)).slice(0,9000),
      "",
      "Escolha agora as próximas etapas. Se o objetivo já estiver concluído, done=true e dê uma resposta curta baseada apenas nos resultados observados."
    ].join("\n");

    let plan=null;
    try{plan=await llmAgent(prompt)}catch(error){
      progress("agente","Falha temporária no planejador, retornando ao fluxo normal");
      return null;
    }
    if(!plan||typeof plan!=="object"){ telemetry("planning.failed",{step:stepNo+1,reason:"Plano inválido"}); return null; }
    telemetry("planning.completed",{runId,step:stepNo+1,done:Boolean(plan.done),plannedSteps:Array.isArray(plan.steps)?plan.steps.length:0});

    if(plan.done){
      finalAnswer=String(plan.answer||"").trim();
      break;
    }

    const steps=Array.isArray(plan.steps)?plan.steps.slice(0,2):[];
    if(!steps.length)break;

    for(const step of steps){
      let completedStep=false;
      for(let attempt=1;attempt<=MAX_ATTEMPTS_PER_STEP;attempt++){
        progress("agente","Etapa "+(stepNo+1)+" tentativa "+attempt+"/"+MAX_ATTEMPTS_PER_STEP+": "+String(step.goal||step.command||step.tool||"etapa"));
        telemetry("step.started",{step:stepNo+1,attempt,tool:String(step.tool||""),goal:String(step.goal||"").slice(0,300)});
        const critical=isCriticalStep(step);
        if(critical && !/confirmado|confirma(?:do)?|autoriza(?:do)?|pode executar/i.test(String(step.command||""))){
          const reason="Ação crítica pausada até haver confirmação explícita.";
          observations.push({step:stepNo+1,attempt,tool:String(step.tool||""),command:String(step.command||""),ok:false,answer:reason,verification:{verified:false,confidence:1,reason},stopPoint:{required:true,approved:false,reason}});
          finalAnswer=reason;
          break;
        }
        const result=await executeStep(step);
        telemetry("step.executed",{step:stepNo+1,attempt,tool:result.tool,ok:Boolean(result.ok),command:String(result.command||"").slice(0,300)});
        progress("agente","Validando resultado: "+String(step.goal||step.command||"etapa"));
        const verification=await verifyStep({question:q,step,result,observations});
        const checkpoint=stopPoint(step,result,verification);
        telemetry("step.validated",{step:stepNo+1,attempt,verified:Boolean(verification.verified),confidence:verification.confidence,stopRequired:checkpoint.required,stopApproved:checkpoint.approved});
        observations.push({
          step:stepNo+1,attempt,tool:result.tool,command:result.command,ok:result.ok,
          answer:result.answer,result:result.result,verification,stopPoint:checkpoint
        });
        if(result.tool==="web"&&Array.isArray(result.result)){
          observations[observations.length-1].result=result.result.slice(0,8).map(x=>({title:x.title,url:x.url}));
        }
        if(checkpoint.required&&!checkpoint.approved){
          progress("agente","Ponto de parada acionado: "+checkpoint.reason);
          telemetry("critical.stop",{step:stepNo+1,attempt,reason:checkpoint.reason});
          finalAnswer=checkpoint.reason;
          break;
        }
        if(verification.verified&&result.ok){
          completedStep=true;
          telemetry("step.completed",{step:stepNo+1,attempt});
          break;
        }
        if(!result.ok&&result.command==="PEDIR_INFORMACAO"){
          finalAnswer=result.answer;
          break;
        }
        if(attempt<MAX_ATTEMPTS_PER_STEP){
          progress("agente","Etapa não validada; nova tentativa controlada");
          telemetry("step.retry",{step:stepNo+1,nextAttempt:attempt+1});
        }
      }
      if(finalAnswer)break;
      if(!completedStep){
        finalAnswer="Não consegui validar a etapa \"" + String(step.goal||step.command||"") + "\" após " + MAX_ATTEMPTS_PER_STEP + " tentativas. Parei para evitar um loop.";
        break;
      }
    }
    if(finalAnswer)break;
  }

  if(!finalAnswer&&observations.length){
    const successful=observations.filter(x=>x.ok);
    if(successful.length)finalAnswer=successful.map(x=>x.answer).filter(Boolean).slice(-3).join("\n\n");
  }
  if(!finalAnswer)return null;

  progress("reflexao","Revisando a resposta antes de entregar");
  telemetry("reflection.started",{steps:observations.length});
  const reflection=await reflectOnAnswer({question:q,answer:finalAnswer,observations});
  finalAnswer=String(reflection.revised_answer||finalAnswer).trim();
  telemetry("reflection.completed",{approved:Boolean(reflection.approved),issues:Array.isArray(reflection.issues)?reflection.issues.slice(0,5):[]});
  if(!finalAnswer)return null;

  telemetry("agent.completed",{runId,steps:observations.length,approved:Boolean(reflection.approved)});
  return {
    answer:finalAnswer,
    provider:"Llama Agent",
    engine:"Isaac Autonomous Agent",
    agent:{
      autonomous:true,
      steps:observations.length,
      completed:true,
      runId,
      trace:observations.map(x=>({step:x.step,tool:x.tool,command:x.command,ok:x.ok,answer:x.answer,verified:x.verification?.verified??x.ok,confidence:x.verification?.confidence??0})),
      reflection:{approved:reflection.approved,issues:reflection.issues||[],revised:Boolean(reflection.revised_answer&&reflection.revised_answer!==String(finalAnswer).trim())}
    }
  };
}
