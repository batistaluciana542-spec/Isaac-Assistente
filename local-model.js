const DEFAULT_BASE="http://127.0.0.1:11434";
function baseUrl(){
  return String(process.env.ISAAC_LOCAL_MODEL_URL_4||DEFAULT_BASE).trim().replace(/\/$/,"");
}
function modelName(){
  return String(process.env.ISAAC_LOCAL_MODEL_3||"gemma4:e4b").trim();
}
function reasoningEnabled(){
  return String(process.env.ISAAC_REASONING_MODE_5||"true").toLowerCase() !== "false";
}
function isGemma4(){
  return /^gemma4(?::|$)/i.test(modelName());
}
function cleanReasoningOutput(text){
  const raw=String(text||"").trim();
  if(!raw)return "";
  const withoutThink=raw.replace(/<think>[\s\S]*?<\/think>/gi,"").trim();
  return withoutThink.replace(/^<think>[\s\S]*?<\/think>/i,"").trim();
}
export function localModelConfigured(){
  return String(process.env.ISAAC_LOCAL_MODEL_ENABLED_2||"").toLowerCase()==="true" ||
    !!(process.env.ISAAC_LOCAL_MODEL_URL||process.env.ISAAC_LOCAL_MODEL_URL_4) ||
    !!process.env.OLLAMA_HOST;
}
export async function askLocalModel({messages,temperature=0.45,maxTokens=700,timeoutMs=45000,think}={}){
  if(!localModelConfigured()) return null;
  const list=Array.isArray(messages)?messages:[];
  if(!list.length)return null;
  const prompt=list.map(m=>{
    const role=String(m?.role||"user").toUpperCase();
    const content=String(m?.content||"").trim();
    return content?role+":\n"+content:"";
  }).filter(Boolean).join("\n\n");
  if(!prompt)return null;
  const maxWaitCap=Math.max(3000,Number(process.env.ISAAC_LOCAL_MODEL_MAX_WAIT_MS)||15000);
  const maxWait=Math.max(3000,Math.min(Number(timeoutMs)||8000,maxWaitCap));
  const requests=[];
  if(think===false){
    requests.push({endpoint:"/api/generate",body:{model:modelName(),prompt,stream:false,think:false,options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}}});
    requests.push({endpoint:"/api/chat",body:{model:modelName(),messages:list,stream:false,think:false,options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}}});
  }else{
    requests.push({endpoint:"/api/chat",body:{model:modelName(),messages:[...(reasoningEnabled()?[{role:"system",content:(isGemma4()?"<|think|>":"")+"Use reasoning internally before answering. Do not expose chain-of-thought, hidden analysis or <think> blocks. Return only the final answer in Portuguese do Brasil."}]:[]),...list],stream:false,...(typeof think==="boolean"?{think}:{}),options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}}});
  }
  let lastStatus=0;
  let lastError="";
  // Uma única tentativa curta evita que uma pergunta fique presa por até
  // vários ciclos quando o Ollama/Gemma não está acessível.
  for(let round=0;round<1;round++){
    for(const req of requests.slice(0, think===false ? 1 : requests.length)){
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),maxWait);
      try{
        const url=baseUrl()+req.endpoint;
        const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body:JSON.stringify(req.body)});
        lastStatus=response.status;
        if(!response.ok){
          lastError="HTTP "+response.status;
          try{const errText=await response.text();lastError+=": "+String(errText||"").slice(0,300);}catch{}
          continue;
        }
        const data=await response.json();
        const generated=cleanReasoningOutput(data?.response ?? data?.message?.content ?? data?.output_text);
        if(generated){
          try{
            console.log("[LOCAL_MODEL] RESPOSTA DO MODELO LOCAL",{model:modelName(),endpoint:req.endpoint,reasoning:reasoningEnabled(),timeoutMs:maxWait});
          }catch{}
          return generated;
        }
        lastError="HTTP "+response.status+" sem texto final";
      }catch(e){
        lastError=e?.name==="AbortError"?"timeout":String(e?.message||e).slice(0,300);
      }finally{clearTimeout(timer);}
    }
    try{
      const wait=Math.min(1200,250*(round+1));
      await new Promise(resolve=>setTimeout(resolve,wait));
    }catch{}
  }
  try{
    const logger=globalThis?.console;
    logger?.warn?.("[LOCAL_MODEL] Modelo local indisponível", {model:modelName(),baseUrl:baseUrl(),status:lastStatus,error:lastError});
  }catch{}
  return null;
}
export function localModelInfo(){
  return {configured:localModelConfigured(),baseUrl:baseUrl(),model:modelName()};
}

export async function localModelStatus({timeoutMs=5000}={}) {
  const configured=localModelConfigured();
  const info=localModelInfo();
  if(!configured)return {configured:false,reachable:false,model:info.model,baseUrl:info.baseUrl,installed:false,error:"Modelo local não configurado."};
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),Math.max(1000,Number(timeoutMs)||5000));
  try{
    const response=await fetch(baseUrl()+"/api/tags",{method:"GET",signal:controller.signal});
    if(!response.ok)return {configured:true,reachable:true,model:info.model,baseUrl:info.baseUrl,installed:false,status:response.status,error:"Ollama respondeu HTTP "+response.status+"."};
    const data=await response.json();
    const models=Array.isArray(data?.models)?data.models:[];
    const target=String(info.model||"").trim();
    const installed=models.some(item=>String(item?.name||item?.model||"").trim()===target);
    return {configured:true,reachable:true,model:target,baseUrl:info.baseUrl,installed,status:response.status,availableModels:models.map(item=>String(item?.name||item?.model||"").trim()).filter(Boolean).slice(0,50)};
  }catch(e){
    return {configured:true,reachable:false,model:info.model,baseUrl:info.baseUrl,installed:false,error:e?.name==="AbortError"?"timeout":String(e?.message||e).slice(0,300)};
  }finally{clearTimeout(timer);}
}
