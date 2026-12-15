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
    const text=cleanReasoningOutput(data?.message?.content);
    return text||null;
  }catch{
    return null;
  }finally{
    clearTimeout(timer);
  }
}
export function localModelInfo(){
  return {configured:localModelConfigured(),baseUrl:baseUrl(),model:modelName()};
}
