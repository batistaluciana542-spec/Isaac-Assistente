#!/usr/bin/env node

const BASE_URL=String(process.env.ISAAC_TEST_BASE_URL||process.env.TEST_BASE_URL||"http://127.0.0.1:3000").replace(/\/$/,"");
const API_KEY=String(process.env.ISAAC_TEST_API_KEY||process.env.ISAAC_API_KEY||"").trim();
const TIMEOUT_MS=Math.max(15000,Number(process.env.ISAAC_TEST_TIMEOUT_MS)||120000);
const SESSION="full-tester-"+Date.now();

let failures=0, warnings=0;
function headers(extra={}){const h={"Content-Type":"application/json",...extra};if(API_KEY)h["x-api-key"]=API_KEY;return h;}
async function request(path,{method="GET",body,headers:extra={},retry429=true}={}){
 const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),TIMEOUT_MS);
 try{const r=await fetch(BASE_URL+path,{method,headers:headers(extra),body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});
 const text=await r.text();let data=null;try{data=JSON.parse(text);}catch{}
 if(r.status===429&&retry429){
  const wait=Math.min(65000,Math.max(1000,(Number(r.headers.get("retry-after"))||60)*1000));
  console.log(`[INFO] Rate limit do servidor em ${path}; aguardando ${Math.ceil(wait/1000)}s e tentando novamente.`);
  await new Promise(resolve=>setTimeout(resolve,wait));
  return request(path,{method,body,headers:extra,retry429:false});
 }
 return{status:r.status,data,text};
 }finally{clearTimeout(timer);}
}
function check(name,ok,detail=""){console.log(`[${ok?"PASS":"FAIL"}] ${name}${detail?" | "+detail:""}`);if(!ok)failures++;}
function warn(name,detail=""){console.log(`[WARN] ${name}${detail?" | "+detail:""}`);warnings++;}
function textOf(r){return String(r.data?.answer??r.data?.response??"").trim();}
function hasAny(s,terms){const n=String(s||"").toLowerCase();return terms.some(t=>n.includes(t.toLowerCase()));}
async function chat(question,sessionId=SESSION){return request("/api/chat",{method:"POST",body:{question,sessionId}});}

console.log("\nISAAC FULL SITE TESTER");
console.log("Alvo:",BASE_URL);console.log("Sessão:",SESSION);console.log("");

const health=await request("/api/health");
check("Health",health.status===200&&health.data?.ok===true,`HTTP ${health.status}`);
if(health.data)console.log("  engine:",health.data.engine||"-","| local:",health.data.localModel?.model||"-","| Groq:",health.data.grok?.configured?"configurado":"não configurado","| voz:",health.data.persistence?"persistência":"-");

const self=await request("/api/self-test");
check("Autoteste interno",self.status===200&&self.data?.ok===true,`HTTP ${self.status}`);
for(const t of self.data?.tests||[])check("  "+t.name,t.ok,t.detail||"");

const identity=await chat("Quem é você?");
check("Identidade",identity.status===200&&hasAny(textOf(identity),["Isaac","Anthony"]),"HTTP "+identity.status+" | "+textOf(identity).slice(0,180));

const math=await chat("Quanto é trinta vezes vinte e cinco?");
check("Matemática por extenso",math.status===200&&textOf(math).includes("750"),"HTTP "+math.status+" | "+textOf(math));

const convo=await chat("Explique em uma frase por que o céu parece azul.");
check("Conversa natural",convo.status===200&&textOf(convo).length>15,"HTTP "+convo.status);

const fact=await chat("Quem foi Albert Einstein?");
check("Conhecimento",fact.status===200&&hasAny(textOf(fact),["einstein","relatividade","físico","fisico"]),"HTTP "+fact.status+" | "+textOf(fact).slice(0,240));

const correction=await chat("Você entendeu esta correção: compromisso amanhã às 15 horas com João. Aprenda essa correção.",SESSION+"-learning");
check("Aprendizado de correção",correction.status===200&&hasAny(textOf(correction),["correção","joão","15"]),"HTTP "+correction.status+" | "+textOf(correction).slice(0,240));

const memory=await request("/api/memory");
check("Endpoint de memória",memory.status===200&&memory.data?.facts!==undefined,"HTTP "+memory.status);
const dataset=await request("/api/training/dataset");
check("Dataset de aprendizagem",dataset.status===200&&Array.isArray(dataset.data?.examples),"HTTP "+dataset.status);

const unique="TESTE ISAAC "+Date.now();
const learn=await chat("Aprenda que "+unique+" é um teste automatizado do Isaac.",SESSION+"-fact");
check("Aprendizado de fato",learn.status===200&&textOf(learn).length>0,"HTTP "+learn.status);
const memory2=await request("/api/memory");
const memText=JSON.stringify(memory2.data||{});
check("Persistência de memória",memory2.status===200&&memText.toLowerCase().includes(unique.toLowerCase()),"fato único localizado na memória");

const event=await chat("Marque um compromisso amanhã às 15 horas chamado "+unique,SESSION+"-actions");
check("Criar compromisso",event.status===200&&hasAny(textOf(event),["compromisso","registrado","15:00","15 horas"]),"HTTP "+event.status+" | "+textOf(event).slice(0,220));
const events=await chat("Quais são meus compromissos?",SESSION+"-actions");
check("Consultar compromissos",events.status===200&&hasAny(textOf(events),[unique,"compromisso"]),"HTTP "+events.status+" | "+textOf(events).slice(0,300));

const task=await chat("Crie uma tarefa chamada "+unique,SESSION+"-actions");
check("Criar tarefa",task.status===200&&hasAny(textOf(task),["tarefa","registrado","criada"]),"HTTP "+task.status+" | "+textOf(task).slice(0,220));
const tasks=await chat("Quais são minhas tarefas?",SESSION+"-actions");
check("Consultar tarefas",tasks.status===200&&hasAny(textOf(tasks),[unique,"tarefa"]),"HTTP "+tasks.status+" | "+textOf(tasks).slice(0,300));

const finance=await chat("Gastei R$ 0,01 no teste automatizado "+unique,SESSION+"-finance");
check("Registrar gasto",finance.status===200&&hasAny(textOf(finance),["gasto","0,01","registr"]),"HTTP "+finance.status+" | "+textOf(finance).slice(0,220));
const finances=await chat("Quais são meus gastos?",SESSION+"-finance");
check("Consultar gastos",finances.status===200&&hasAny(textOf(finances),[unique,"0,01","gasto"]),"HTTP "+finances.status+" | "+textOf(finances).slice(0,300));

const summary=await chat("Qual é meu resumo financeiro?",SESSION+"-finance");
check("Resumo financeiro",summary.status===200&&hasAny(textOf(summary),["saldo","entradas","gastos"]),"HTTP "+summary.status+" | "+textOf(summary).slice(0,240));

const search=await request("/api/search?q="+encodeURIComponent("quem foi Albert Einstein"));
check("Pesquisa web",search.status===200&&Array.isArray(search.data?.results),"HTTP "+search.status+" | resultados "+(search.data?.results?.length??0));

const logs=await request("/api/logs?limit=50");
check("Logs",logs.status===200&&Array.isArray(logs.data?.logs),"HTTP "+logs.status);
const monitor=await request("/api/monitor?limit=20&telemetryLimit=20&learningLimit=20");
check("Monitoramento",monitor.status===200&&monitor.data?.memory!==undefined&&monitor.data?.primoris!==undefined,"HTTP "+monitor.status);

const conversation=await request("/api/conversation?sessionId="+encodeURIComponent(SESSION));
check("Persistência da conversa",conversation.status===200&&Array.isArray(conversation.data?.messages),"HTTP "+conversation.status);

const exp=await request("/api/export");
check("Exportação",exp.status===200&&exp.data?.ok===true&&exp.data?.counts,"HTTP "+exp.status);

const info=await request("/api/isaac/info");
check("API externa /api/isaac/info",info.status===200&&info.data?.endpoint==="/api/isaac/chat","HTTP "+info.status);

if(API_KEY){
 const noKey=await request("/api/isaac/info",{headers:{"x-api-key":"chave-invalida-"+Date.now()}});
 check("Segurança da API",noKey.status===401,"esperado HTTP 401, recebido "+noKey.status);
}else warn("Segurança da API","ISAAC_TEST_API_KEY não configurada no runner");

const stream=await request("/api/chat/stream",{method:"POST",body:{question:"Responda apenas: teste de streaming.",sessionId:SESSION+"-stream"}});
check("Chat por streaming",stream.status===200&&stream.text.includes("event: done"),"HTTP "+stream.status);

if(String(process.env.ISAAC_TEST_VOICE||"").toLowerCase()==="true"){
 const tts=await request("/api/tts",{method:"POST",body:{text:"Teste de voz do Isaac."}});
 check("TTS ElevenLabs",tts.status===200&&tts.text.length>100,"HTTP "+tts.status+" | bytes "+tts.text.length);
}else warn("TTS ElevenLabs","teste de voz desativado para não consumir créditos; use ISAAC_TEST_VOICE=true");

console.log("");
if(failures){console.error(`TESTE FULL FINAL: FALHOU (${failures} falha(s), ${warnings} aviso(s))`);process.exit(1);}
console.log(`TESTE FULL FINAL: APROVADO (${warnings} aviso(s))`);
