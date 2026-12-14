const DEFAULT_BASE="http://127.0.0.1:11434";
function baseUrl(){
  return String(process.env.ISAAC_LOCAL_MODEL_URL||process.env.OLLAMA_HOST||DEFAULT_BASE).trim().replace(/\/$/,"");
}
function modelName(){
  return String(process.env.ISAAC_LOCAL_MODEL||"qwen3.5:9b").trim();
}
export function localModelConfigured(){
  return String(process.env.ISAAC_LOCAL_MODEL_ENABLED||"").toLowerCase()==="true" ||
    !!process.env.ISAAC_LOCAL_MODEL_URL ||
    !!process.env.OLLAMA_HOST;
}
export async function askLocalModel({messages,temperature=0.45,maxTokens=700,timeoutMs=45000}={}){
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
        messages:Array.isArray(messages)?messages:[],
        stream:false,
        options:{temperature:Number(temperature)||0.45,num_predict:Number(maxTokens)||700}
      })
    });
    if(!response.ok) return null;
    const data=await response.json();
    const text=String(data?.message?.content||"").trim();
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
