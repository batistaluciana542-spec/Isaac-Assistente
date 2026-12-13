import { runPrimorisAction } from "./primoris-capabilities.js";
import { runTools, formatToolResult } from "./tools.js";
import { withRetry, httpError } from "./resilience.js";

const MAX_STEPS = Math.max(1, Math.min(Number(process.env.ISAAC_AGENT_MAX_STEPS)||5, 8));
const MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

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
            "Transforme um objetivo do usuário em passos executáveis.",
            "Use raciocínio, lógica e contexto. Não imite estilo.",
            "Não revele cadeia de pensamento. Retorne somente um plano estruturado em JSON.",
            "Ferramentas disponíveis: primoris (tarefas, eventos, lembretes, estudos, oportunidades, notas e finanças), calculator, web.",
            "Cada passo deve ter: tool, command, goal. tool deve ser primoris, calculator ou web.",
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

  if(tool==="calculator"){
    const result=runTools(command);
    return result?{ok:true,tool,command,result,answer:formatToolResult(result)}:{ok:false,tool,command,answer:"Não consegui calcular essa expressão."};
  }

  if(tool==="primoris"){
    const result=await runPrimorisAction(command);
    return result?{ok:true,tool,command,result,answer:result.answer||formatToolResult(result)}:{ok:false,tool,command,answer:"A ação não foi reconhecida ou não pôde ser executada."};
  }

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
  for(let stepNo=0;stepNo<MAX_STEPS;stepNo++){
    progress("agente","Planejando etapa "+(stepNo+1));
    const prompt=[
      "OBJETIVO DO USUÁRIO:",
      q,
      "",
      "CONTEXTO RECENTE:",
      String(context||"").slice(0,4500),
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
    if(!plan||typeof plan!=="object")return null;

    if(plan.done){
      finalAnswer=String(plan.answer||"").trim();
      break;
    }

    const steps=Array.isArray(plan.steps)?plan.steps.slice(0,2):[];
    if(!steps.length)break;

    for(const step of steps){
      progress("agente","Executando: "+String(step.goal||step.command||step.tool||"etapa"));
      const result=await executeStep(step);
      progress("agente","Verificando resultado: "+String(step.goal||step.command||"etapa"));
      const verification=await verifyStep({question:q,step,result,observations});
      observations.push({
        step:stepNo+1,
        tool:result.tool,
        command:result.command,
        ok:result.ok,
        answer:result.answer,
        result:result.result,
        verification
      });
      if(result.tool==="web"&&Array.isArray(result.result)){
        observations[observations.length-1].result=result.result.slice(0,8).map(x=>({title:x.title,url:x.url}));
      }
      if(!verification.verified){
        progress("agente","Submeta não confirmada; o planejador decidirá se deve corrigir ou tentar novamente");
      }
      if(!result.ok&&result.command==="PEDIR_INFORMACAO"){
        finalAnswer=result.answer;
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

  return {
    answer:finalAnswer,
    provider:"Llama Agent",
    engine:"Isaac Autonomous Agent",
    agent:{
      autonomous:true,
      steps:observations.length,
      completed:true,
      trace:observations.map(x=>({step:x.step,tool:x.tool,command:x.command,ok:x.ok,answer:x.answer,verified:x.verification?.verified??x.ok,confidence:x.verification?.confidence??0}))
    }
  };
}
