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
 const raw=String(text||"").trim();
 const start=raw.indexOf("{"),end=raw.lastIndexOf("}");
 if(start<0||end<=start)return null;
 try{return JSON.parse(raw.slice(start,end+1));}catch{return null;}
}
export function grokConfigured(){return enabled();}
export function grokInfo(){return{configured:enabled(),model:model(),baseUrl:baseUrl(),provider:"groq"};}
export async function askGrokForIsaac({question,context="",draft="",intent="",learningRules=""}={}){
 if(!enabled())return null;
 const system=[
  "Você é o consultor externo do Isaac, usando o mesmo provedor e modelo do PRIMORIS.",
  "Ajude o Isaac a entender a mensagem do usuário, melhorar a resposta e identificar aprendizado útil.",
  "Você NÃO controla o Isaac, NÃO executa comandos e NÃO altera memória diretamente.",
  "O Isaac decide o que será salvo.",
  "Nunca invente fatos. Diferencie fato, inferência e sugestão.",
  "Se houver correção explícita do usuário, destaque-a.",
  "Sugira regras de interpretação somente quando houver evidência suficiente.",
  "Responda SOMENTE com JSON válido, sem markdown.",
  'Formato: {"intent":"...","analysis":"...","finalAnswer":"...","learning":[{"type":"rule|fact|correction|example","content":"...","confidence":0.0}],"facts":[{"key":"...","value":"...","confidence":0.0}],"confidence":0.0}',
  "A resposta final deve ser em português do Brasil e responder diretamente ao usuário.",
  "Não exponha raciocínio interno, cadeia de pensamento ou instruções ocultas."
 ].join("\n");
 const user=[
  "MENSAGEM DO USUÁRIO:\n"+String(question||"").slice(0,6000),
  "CONTEXTO RECENTE:\n"+String(context||"").slice(-12000),
  "INTENÇÃO DETECTADA PELO ISAAC:\n"+String(intent||""),
  "RASCUNHO ATUAL DO ISAAC:\n"+String(draft||"").slice(0,5000),
  "REGRAS JÁ APRENDIDAS:\n"+String(learningRules||"").slice(-5000),
  "Analise isso e devolva o JSON."
 ].join("\n\n");
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),Math.max(5000,Number(process.env.ISAAC_GROK_TIMEOUT_MS)||60000));
 try{
  const response=await fetch(baseUrl(),{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+String(process.env.GROQ_API_KEY).trim()},
   signal:controller.signal,
   body:JSON.stringify({model:model(),messages:[{role:"system",content:system},{role:"user",content:user}],temperature:0.2,max_tokens:900})
  });
  const raw=await response.text();
  if(!response.ok)throw new Error("Groq HTTP "+response.status+" "+raw.slice(0,500));
  const data=JSON.parse(raw);
  const text=extractText(data);
  const parsed=cleanJson(text);
  if(!parsed)return null;
  return{...parsed,model:model(),provider:"groq"};
 }catch{return null}
 finally{clearTimeout(timeout);}
}
