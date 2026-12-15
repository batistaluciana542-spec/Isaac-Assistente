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
    const response=await fetch(baseUrl()+"/api/chat",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      signal:controller.signal,
      body:JSON.stringify({
        model:modelName(),
        messages:[
          ...(reasoningEnabled() && think !== false ? [{role:"system",content:"Use reasoning internally before answering. Do not expose chain-of-thought, hidden analysis or <think> blocks. Return only the final answer in Portuguese do Brasil."}] : []),
          ...(Array.isArray(messages)?messages:[])
        ],
        stream:false,
        ...(typeof think === "boolean" ? {think} : {}),
        options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}
      })
    });
    if(!response.ok) return null;
    const data=await response.json();
    const text=cleanReasoningOutput(
      data?.message?.content ??
      data?.response ??
      data?.output_text ??
      data?.output?.[0]?.content?.[0]?.text
    );
    if(text) return text;

    // Alguns proxies/servidores compatíveis com Ollama podem devolver a resposta
    // final fora de message.content. Tente o endpoint /api/generate sem expor
    // nenhum campo de raciocínio interno.
    const prompt=Array.isArray(messages)
      ? messages.map(m=>String(m?.content||"").trim()).filter(Boolean).join("\n\n")
      : "";
    if(!prompt) return null;
    const fallback=await fetch(baseUrl()+"/api/generate",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      signal:controller.signal,
      body:JSON.stringify({
        model:modelName(),
        prompt,
        stream:false,
        ...(typeof think === "boolean" ? {think} : {}),
        options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}
      })
    });
    if(!fallback.ok) return null;
    const fallbackData=await fallback.json();
    return cleanReasoningOutput(fallbackData?.response ?? fallbackData?.message?.content) || null;
  }catch{
    return null;
  }finally{
    clearTimeout(timer);
  }
}
export function localModelInfo(){
  return {configured:localModelConfigured(),baseUrl:baseUrl(),model:modelName()};
}
