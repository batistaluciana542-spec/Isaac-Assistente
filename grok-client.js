const DEFAULT_MODEL="openai/gpt-oss-120b";
const DEFAULT_BASE_URL="https://api.groq.com/openai/v1/chat/completions";

function enabled(){
 return String(process.env.ISAAC_GROK_ENABLED||"true").toLowerCase()!=="false"&&!!String(process.env.GROQ_API_KEY||"").trim();
}
function model(){return String(process.env.ISAAC_GROK_MODEL||process.env.GROQ_MODEL||DEFAULT_MODEL).trim();}
function baseUrl(){return String(process.env.GROQ_BASE_URL||DEFAULT_BASE_URL).trim().replace(/\/$/,"");}
function extractText(data){
 const c=data?.choices?.[0]?.message?.content;
 if(typeof c==="string")return c.trim();
 if(Array.isArray(c))return c.map(x=>typeof x?.text==="string"?x.text:"").filter(Boolean).join("\n").trim();
 return "";
}
function cleanJson(text){
 const raw=String(text||"").trim().replace(/^\`\`\`(?:json)?\s*/i,"").replace(/\s*\`\`\`$/,"").trim();
 const start=raw.indexOf("{"),end=raw.lastIndexOf("}");
 if(start<0||end<=start)return null;
 try{return JSON.parse(raw.slice(start,end+1));}catch{return null;}
}
function safeLog(message,data={}){
 try{
  if(typeof log==="function")log("GROQ",message,data);
 }catch{}
}
function headerInfo(headers){
 return{
  requestRemaining:headers.get("x-ratelimit-remaining-requests")||"",
  requestLimit:headers.get("x-ratelimit-limit-requests")||"",
  tokenRemaining:headers.get("x-ratelimit-remaining-tokens")||"",
  tokenLimit:headers.get("x-ratelimit-limit-tokens")||"",
  retryAfter:headers.get("retry-after")||""
 };
}
async function groqRequest({messages,maxTokens=900,temperature=0.2,timeoutMs=15000}={}){
 const run=async(useResponseFormat=true)=>{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),Math.max(5000,Number(timeoutMs)||15000));
  try{
   const payload={
    model:model(),
    messages,
    temperature,
    max_completion_tokens:maxTokens
   };
   if(useResponseFormat)payload.response_format={type:"json_object"};
   const response=await fetch(baseUrl(),{
    method:"POST",
    headers:{
     "Content-Type":"application/json",
     "Authorization":"Bearer "+String(process.env.GROQ_API_KEY||""),
     "Accept":"application/json"
    },
    signal:controller.signal,
    body:JSON.stringify(payload)
   });
   const raw=await response.text();
   const limits=headerInfo(response.headers);
   let errorMessage="";
   try{
    const parsed=JSON.parse(raw);
    errorMessage=String(parsed?.error?.message||parsed?.message||"").slice(0,1000);
   }catch{}
   safeLog("RESULTADO HTTP DO GROQ",{
    status:response.status,
    ok:response.ok,
    model:model(),
    endpoint:baseUrl(),
    responseFormat:useResponseFormat,
    ...limits,
    error:errorMessage,
    rawPreview:String(raw||"").slice(0,1200)
   });
   return{ok:response.ok,status:response.status,raw,limits,error:errorMessage};
  }catch(e){
   const error=String(e?.name==="AbortError"?"timeout":e?.message||e).slice(0,500);
   safeLog("ERRO DE REDE DO GROQ",{status:0,ok:false,model:model(),endpoint:baseUrl(),responseFormat:useResponseFormat,error});
   return{ok:false,status:0,raw:"",error};
  }finally{clearTimeout(timeout);}
 };
 let result=await run(true);
 // Alguns modelos/contas rejeitam response_format=json_object. Nesse caso,
 // repete a mesma solicitação sem response_format e mantém o parser JSON do Isaac.
 if(!result.ok&&result.status===400){
  safeLog("RETRY DO GROQ SEM response_format",{status:400,model:model(),reason:result.error||"HTTP 400"});
  result=await run(false);
 }
 if(!result.ok&&(result.status===429||result.status>=500)){
  const waitMs=Math.min(3000,Math.max(250,Number(result.limits?.retryAfter||0)*1000||750));
  safeLog("RETRY AUTOMÁTICO DO GROQ",{
   status:result.status,
   waitMs,
   reason:result.error||("HTTP "+result.status)
  });
  await new Promise(resolve=>setTimeout(resolve,waitMs));
  result=await run(false);
 }
 return result;
}
export async function testGrokConnection(){
 if(!enabled())return{ok:false,status:0,reason:"Groq desativado ou GROQ_API_KEY ausente.",model:model(),endpoint:baseUrl()};
 const result=await groqRequest({
  timeoutMs:10000,
  maxTokens:120,
  temperature:0,
  messages:[
   {role:"system",content:"Responda SOMENTE JSON válido: {"ok":true,"message":"teste"}."},
   {role:"user",content:"Teste de conexão do Isaac."}
  ]
 });
 if(!result.ok)return{ok:false,status:result.status,reason:result.error||("HTTP "+result.status),model:model(),endpoint:baseUrl(),limits:result.limits||{}};
 const data=(()=>{try{return JSON.parse(result.raw);}catch{return null;}})();
 const parsed=cleanJson(extractText(data));
 return{ok:Boolean(parsed?.ok===true),status:result.status,reason:parsed?"":"Groq respondeu, mas o JSON do teste é inválido.",model:model(),endpoint:baseUrl(),limits:result.limits||{}};
}
export function grokConfigured(){return enabled();}
export function grokInfo(){return{configured:enabled(),model:model(),baseUrl:baseUrl(),provider:"groq"};}

export async function reviewGrokAnswer({question,answer="",context="",intent="",sources=0}={}){
 if(!enabled()||!String(answer||"").trim())return{approved:true,answer:String(answer||""),confidence:0};
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||15000,
  maxTokens:700,
  temperature:0,
  messages:[
   {role:"system",content:"Você é o revisor final do Isaac. IDENTIDADE OBRIGATÓRIA: o assistente é ISAAC, desenvolvido por Anthony. Revise uma resposta já produzida. Retorne SOMENTE um objeto JSON válido com approved:boolean, answer:string, confidence:number e issues:string[]. Preserve fatos, nomes e números apoiados pelo contexto. Corrija erros claros, não invente informação, não exponha raciocínio interno e mantenha português do Brasil."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nRESPOSTA:\n"+String(answer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-7000)+"\n\nINTENÇÃO:"+String(intent||"")+"\nFONTES:"+String(sources||0)}
  ]
 });
 if(!result.ok)return{approved:false,answer:String(answer||""),confidence:0,issues:["Groq HTTP "+result.status+(result.error?" ("+result.error+")":"")],reviewError:true};
 let data;
 try{data=JSON.parse(result.raw);}catch{return{approved:false,answer:String(answer||""),confidence:0,issues:["Resposta HTTP do Groq não é JSON válido."],reviewError:true};}
 const text=extractText(data),parsed=cleanJson(text);
 if(!parsed)return{approved:false,answer:String(answer||""),confidence:0,issues:["Groq respondeu, mas o conteúdo não contém JSON de revisão válido."],reviewError:true};
 return{approved:parsed.approved===true,answer:String(parsed.answer||answer||"").trim(),confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),issues:Array.isArray(parsed.issues)?parsed.issues.slice(0,8):[]};
}

export async function reviewIsaacSecondAnswer({question,firstAnswer,secondAnswer,context="",intent=""}={}){
 if(!enabled()||!String(secondAnswer||"").trim())return{correct:true,confidence:0,assessment:"",errors:[],hints:[]};
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_REVIEW_TIMEOUT_MS)||12000,
  maxTokens:450,
  temperature:0,
  messages:[
   {role:"system",content:"Você é o professor/revisor do Isaac. Avalie SOMENTE a segunda resposta. Retorne SOMENTE JSON válido no formato {correct:boolean,severity:<none|minor|critical>,confidence:number,assessment:string,errors:string[],hints:string[]}. severity deve ser none, minor ou critical. Não responda ao usuário. Não invente fatos. Português do Brasil."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-6000)+"\n\nINTENÇÃO:"+String(intent||"")}
  ]
 });
 if(!result.ok)return{correct:false,severity:"critical",confidence:0,assessment:"Groq não respondeu à segunda revisão.",errors:["Groq HTTP "+result.status+(result.error?" ("+result.error+")":"")],hints:["Não liberar a resposta sem validação."],reviewError:true};
 let data;try{data=JSON.parse(result.raw);}catch{return{correct:false,severity:"critical",confidence:0,assessment:"Resposta HTTP do Groq não é JSON válido.",errors:["JSON HTTP inválido."],hints:["Não liberar a resposta sem validação."],reviewError:true};}
 const parsed=cleanJson(extractText(data));
 if(!parsed)return{correct:false,severity:"critical",confidence:0,assessment:"Groq respondeu com formato inválido.",errors:["JSON de revisão inválido."],hints:["Não liberar a resposta sem validação."],reviewError:true};
 return{
  correct:parsed.correct===true,
  severity:["none","minor","critical"].includes(String(parsed.severity||"").toLowerCase())?String(parsed.severity).toLowerCase():(parsed.correct===true?"none":"critical"),
  confidence:Math.max(0,Math.min(1,Number(parsed.confidence)||0)),
  assessment:String(parsed.assessment||"").trim(),
  errors:Array.isArray(parsed.errors)?parsed.errors.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[],
  hints:Array.isArray(parsed.hints)?parsed.hints.map(x=>String(x||"").trim()).filter(Boolean).slice(0,5):[]
 };
}

export async function grokFinalCorrection({question,firstAnswer,secondAnswer,review,context=""}={}){
 if(!enabled())return"";
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_FINAL_TIMEOUT_MS)||10000,
  maxTokens:450,
  temperature:0.15,
  messages:[
   {role:"system",content:"Você é o revisor final do Isaac. O Isaac tentou responder duas vezes e continuou errado. Agora você pode responder no lugar dele. Comece naturalmente com 'Não, espera... Errei aqui.' Explique em poucas frases onde a resposta do Isaac estava errada e dê a resposta correta. Não diga que é ChatGPT, OpenAI ou Groq. Português do Brasil."},
   {role:"user",content:"PERGUNTA:\n"+String(question||"").slice(0,5000)+"\n\nPRIMEIRA RESPOSTA:\n"+String(firstAnswer||"").slice(0,5000)+"\n\nSEGUNDA RESPOSTA:\n"+String(secondAnswer||"").slice(0,5000)+"\n\nAVALIAÇÃO FINAL:\n"+JSON.stringify(review||{}).slice(0,5000)+"\n\nCONTEXTO:\n"+String(context||"").slice(-5000)}
  ]
 });
 if(!result.ok)return"";
 try{const data=JSON.parse(result.raw);return String(extractText(data)||"").trim();}catch{return"";}
}

export async function askGrokForIsaac({question,context="",draft="",intent="",learningRules=""}={}){
 if(!enabled())return null;
 const system=[
  "Você é o GATE DE PERMISSÃO do Isaac.",
  "IDENTIDADE: o assistente avaliado é ISAAC, desenvolvido por Anthony.",
  "O Isaac JÁ PRODUZIU UMA RESPOSTA. Sua função é decidir se essa resposta pode ser liberada ao usuário.",
  "Se estiver correta e responder à pergunta, dê correct=true. Se estiver errada, incompleta de forma importante, fora do assunto ou enganosa, dê correct=false.",
  "Quando correct=false, NÃO responda ao usuário no lugar do Isaac. Ensine o Isaac com erros e pistas objetivas.",
  "Erros pequenos de estilo não devem bloquear uma resposta factual correta.",
  "Se a resposta for genérica, como 'Entendi', 'Tô acompanhando', 'continue', 'ok' ou 'não consegui concluir', marque correct=false e severity=critical.",
  "Nunca invente fatos.",
  "Responda SOMENTE com JSON válido.",
  'Formato: {"intent":"...","correct":true,"assessment":"...","errors":[],"hints":[],"learning":[],"facts":[],"confidence":0}',
  "Nunca inclua finalAnswer ou resposta pronta."
 ].join("\n");
 const user=[
  "MENSAGEM DO USUÁRIO:\n"+String(question||"").slice(0,6000),
  "CONTEXTO RECENTE:\n"+String(context||"").slice(-12000),
  "INTENÇÃO DETECTADA:\n"+String(intent||""),
  "RESPOSTA DO ISAAC:\n"+String(draft||"").slice(0,5000),
  "REGRAS JÁ APRENDIDAS:\n"+String(learningRules||"").slice(-5000)
 ].join("\n\n");
 const result=await groqRequest({
  timeoutMs:Number(process.env.ISAAC_GROK_TIMEOUT_MS)||15000,
  maxTokens:900,
  temperature:0,
  messages:[{role:"system",content:system},{role:"user",content:user}]
 });
 if(!result.ok)return null;
 let data;try{data=JSON.parse(result.raw);}catch{
  safeLog("FALHA AO INTERPRETAR JSON HTTP DO GROQ",{status:result.status,rawPreview:String(result.raw||"").slice(0,1200)});
  return null;
 }
 const text=extractText(data),parsed=cleanJson(text);
 if(!parsed){
  safeLog("GROQ RESPONDEU MAS JSON DO GATE É INVÁLIDO",{status:result.status,contentPreview:String(text||"").slice(0,1600)});
  return null;
 }
 safeLog("GATE DO GROQ VALIDADO",{status:result.status,correct:parsed.correct===true,confidence:Number(parsed.confidence)||0});
 return{...parsed,model:model(),provider:"groq"};
}
