#!/usr/bin/env node

const BASE_URL=String(process.env.ISAAC_TEST_BASE_URL||process.env.TEST_BASE_URL||"http://127.0.0.1:3000").replace(/\/$/,"");
const API_KEY=String(process.env.ISAAC_TEST_API_KEY||process.env.ISAAC_API_KEY||"").trim();
const TIMEOUT_MS=Math.max(15000,Number(process.env.ISAAC_TEST_TIMEOUT_MS)||120000);
const SESSION="tester-"+Date.now();

function headers(extra={}){
  const h={"Content-Type":"application/json",...extra};
  if(API_KEY)h["x-api-key"]=API_KEY;
  return h;
}

async function request(path,{method="GET",body}={}){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),TIMEOUT_MS);
  try{
    const r=await fetch(BASE_URL+path,{
      method,
      headers:headers(),
      body:body===undefined?undefined:JSON.stringify(body),
      signal:controller.signal
    });
    const text=await r.text();
    let data=null;
    try{data=JSON.parse(text);}catch{}
    return{status:r.status,data,text};
  }finally{clearTimeout(timer);}
}

function check(name,ok,detail=""){
  const mark=ok?"PASS":"FAIL";
  console.log(`[${mark}] ${name}${detail?" | "+detail:""}`);
  if(!ok)failures++;
}
function responseText(data){
  return String(data?.answer??data?.response??"").trim();
}

let failures=0;
console.log("\nISAAC SITE TESTER");
console.log("Alvo:",BASE_URL);
console.log("Sessão:",SESSION);
console.log("");

const health=await request("/api/health");
check("Servidor /api/health",health.status===200&&health.data?.ok===true,`HTTP ${health.status}`);
if(health.data)console.log("  engine:",health.data.engine||"-","| local:",health.data.localModel?.model||"-","| Groq:",health.data.groq?.configured?"configurado":"não configurado");

const self=await request("/api/self-test");
check("Autoteste interno",self.status===200&&self.data?.ok===true,`HTTP ${self.status}`);
if(Array.isArray(self.data?.tests)){
  for(const t of self.data.tests)check("  "+t.name,t.ok,t.detail||"");
}

const questions=[
  {name:"Identidade",question:"Quem é você?",must:"Isaac"},
  {name:"Matemática",question:"Quanto é trinta vezes vinte e cinco?",must:"750"},
  {name:"Conversa",question:"Explique em uma frase por que o céu parece azul.",must:null},
  {name:"Conhecimento",question:"Quem foi Albert Einstein?",must:null},
  {name:"Correção",question:"Você entendeu esta correção: compromisso amanhã às 15 horas com João.",must:null}
];

for(const item of questions){
  const started=Date.now();
  try{
    const r=await request("/api/chat",{
      method:"POST",
      body:{question:item.question,sessionId:SESSION}
    });
    const answer=responseText(r.data);
    check(item.name,r.status===200&&answer.length>0,`HTTP ${r.status} | ${Date.now()-started}ms`);
    if(answer)console.log("  Isaac:",answer.slice(0,500).replace(/\n/g," "));
    if(item.must)check(item.name+" conteúdo esperado",answer.toLowerCase().includes(item.must.toLowerCase()),"esperado: "+item.must);
  }catch(e){
    check(item.name,false,e?.name==="AbortError"?"timeout":"erro: "+e.message);
  }
}

try{
  const stream=await request("/api/chat/stream",{
    method:"POST",
    body:{question:"Responda apenas: teste de streaming.",sessionId:SESSION}
  });
  const streamText=stream.text||"";
  check("Chat por streaming",stream.status===200&&streamText.includes("event: done"),`HTTP ${stream.status}`);
}catch(e){
  check("Chat por streaming",false,e.message);
}

const exportResult=await request("/api/export");
check("Exportação de dados",exportResult.status===200&&exportResult.data?.ok===true,`HTTP ${exportResult.status}`);

console.log("");
if(failures){
  console.error(`TESTE FINAL: FALHOU (${failures} falha(s))`);
  process.exit(1);
}
console.log("TESTE FINAL: APROVADO");
