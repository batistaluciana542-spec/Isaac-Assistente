const DEFAULT_BASE="http://127.0.0.1:11434";
function baseUrl(){
  return String(process.env.ISAAC_LOCAL_MODEL_URL||process.env.OLLAMA_HOST||DEFAULT_BASE).trim().replace(/\/$/,"");
}
function modelName(){
  return String(process.env.ISAAC_LOCAL_MODEL||"qwen3:8b").trim();
}
function reasoningEnabled(){
  return String(process.env.ISAAC_REASONING_MODE||"true").toLowerCase() !== "false";
}
function cleanReasoningOutput(text){
  const raw=String(text||"").trim();
  if(!raw)return "";
  const withoutThink=raw.replace(/<think>[\s\S]*?<\/think>/gi,"").trim();
  return withoutThink.replace(/^<think>[\s\S]*?<\/think>/i,"").trim();
}
export function localModelConfigured(){
  return String(process.env.ISAAC_LOCAL_MODEL_ENABLED||"").toLowerCase()==="true" ||
    !!process.env.ISAAC_LOCAL_MODEL_URL ||
    !!process.env.OLLAMA_HOST;
}
export async function askLocalModel({messages,temperature=0.45,maxTokens=700,timeoutMs=45000,think}={}){
  if(!localModelConfigured()) return null;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),Math.max(1000,Number(timeoutMs)||45000));
  try{
    const list=Array.isArray(messages)?messages:[];
    // Para chamadas sem raciocínio, use /api/generate diretamente. Isso evita
    // proxies que colocam a resposta final em campos de thinking e deixam
    // message.content vazio no endpoint /api/chat.
    if(think===false){
      const prompt=list.map(m=>{
        const role=String(m?.role||"user").toUpperCase();
        const content=String(m?.content||"").trim();
        return content?role+":\\n"+content:"";
      }).filter(Boolean).join("\\n\\n");
      if(!prompt)return null;
      const response=await fetch(baseUrl()+"/api/generate",{
        method:"POST",
        headers:{"Content-Type":"application/json"},
        signal:controller.signal,
        body:JSON.stringify({
          model:modelName(),
          prompt,
          stream:false,
          think:false,
          options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}
        })
      });
      if(!response.ok)return null;
      const data=await response.json();
      const generated=cleanReasoningOutput(data?.response ?? data?.message?.content ?? data?.output_text); if(generated)return generated; try{ const chatResponse=await fetch(baseUrl()+"/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body:JSON.stringify({model:modelName(),messages:list,stream:false,think:false,options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}})}); if(chatResponse.ok){ const chatData=await chatResponse.json(); const chatText=cleanReasoningOutput(chatData?.message?.content ?? chatData?.response ?? chatData?.output_text); if(chatText)return chatText; } }catch{} return null;
    }

    const response=await fetch(baseUrl()+"/api/chat",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      signal:controller.signal,
      body:JSON.stringify({
        model:modelName(),
        messages:[
          ...(reasoningEnabled() ? [{role:"system",content:"Use reasoning internally before answering. Do not expose chain-of-thought, hidden analysis or <think> blocks. Return only the final answer in Portuguese do Brasil."}] : []),
          ...list
        ],
        stream:false,
        ...(typeof think === "boolean" ? {think} : {}),
        options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}
      })
    });
    if(!response.ok)return null;
    const data=await response.json();
    return cleanReasoningOutput(data?.message?.content ?? data?.response ?? data?.output_text) || null;
  }catch{
    return null;
  }finally{
    clearTimeout(timer);
  }
}
export function localModelInfo(){
  return {configured:localModelConfigured(),baseUrl:baseUrl(),model:modelName()};
}
