const MAX_LOGS=300;
const logs=[];
const errorListeners=new Set();
const SUPABASE_URL=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
const SUPABASE_TABLE=String(process.env.ISAAC_LOGS_TABLE||"isaac_logs");
let persistenceReady=false;

function safe(value){
  if(value===undefined)return "";
  if(value===null)return null;
  if(typeof value==="string")return value.length>3000?value.slice(0,3000)+"…":value;
  try{
    const text=JSON.stringify(value);
    return text.length>6000?text.slice(0,6000)+"…":JSON.parse(text);
  }catch{return String(value);}
}

function hasPersistence(){return Boolean(SUPABASE_URL&&SUPABASE_KEY);}

async function supabase(pathname,options={}){
  if(!hasPersistence())return null;
  const r=await fetch(SUPABASE_URL+"/rest/v1/"+pathname,{
    ...options,
    headers:{
      apikey:SUPABASE_KEY,
      Authorization:"Bearer "+SUPABASE_KEY,
      "Content-Type":"application/json",
      ...(options.headers||{})
    }
  });
  if(!r.ok)throw new Error("Supabase logs HTTP "+r.status);
  const text=await r.text();
  return text?JSON.parse(text):null;
}

async function loadPersistedLogs(){
  if(persistenceReady)return;
  persistenceReady=true;
  if(!hasPersistence())return;
  try{
    const rows=await supabase(SUPABASE_TABLE+"?select=entry&order=created_at.desc&limit="+MAX_LOGS);
    const loaded=(Array.isArray(rows)?rows:[]).map(x=>x.entry).filter(Boolean).reverse();
    logs.push(...loaded);
    if(logs.length>MAX_LOGS)logs.splice(0,logs.length-MAX_LOGS);
  }catch(error){
    console.error("[ISAAC][LOGGER] Não foi possível carregar logs persistentes:",error.message);
  }
}

let persistFailures=0,persistOff=false;
function persistEntry(entry){
  if(!hasPersistence()||persistOff)return;
  supabase(SUPABASE_TABLE,{
    method:"POST",
    headers:{"Prefer":"return=minimal"},
    body:JSON.stringify({id:entry.id,created_at:entry.time,entry})
  }).then(()=>{persistFailures=0;}).catch(error=>{
    // Erro de tabela/coluna (400/404) não se resolve sozinho: avisa UMA vez e para de tentar, em vez de poluir o log a cada mensagem.
    if(/HTTP (400|404)/.test(error.message)&&++persistFailures>=3){
      persistOff=true;
      console.error("[ISAAC][LOGGER] Logs no Supabase desligados: a tabela '"+SUPABASE_TABLE+"' não existe ou está diferente. Rode o arquivo supabase-isaac-logs.sql no SQL Editor do Supabase e reinicie o serviço.");
    }else if(!persistOff)console.error("[ISAAC][LOGGER] Falha ao salvar log:",error.message);
  });
}

export function log(type,message,meta={}){
  const entry={
    id:Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,8),
    time:new Date().toISOString(),
    type:String(type||"INFO"),
    message:String(message||""),
    ...Object.fromEntries(Object.entries(meta).map(([k,v])=>[k,safe(v)]))
  };
  logs.push(entry);
  if(logs.length>MAX_LOGS)logs.splice(0,logs.length-MAX_LOGS);
  const level=entry.type==="ERROR"?"error":entry.type==="WARN"?"warn":"log";
  console[level]("[ISAAC]["+entry.type+"]",entry.message,meta);
  persistEntry(entry);
  return entry;
}

export function getLogs(limit=300){
  const n=Math.max(1,Math.min(Number(limit)||300,MAX_LOGS));
  return logs.slice(-n);
}

export function clearLogs(){
  logs.length=0;
  if(hasPersistence()){
    supabase(SUPABASE_TABLE+"?id=not.is.null",{method:"DELETE"}).catch(error=>console.error("[ISAAC][LOGGER] Falha ao limpar logs:",error.message));
  }
}

export function attachRequestLogging(req,res){
  const started=performance.now();
  const requestId=Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7);
  req.isaacRequestId=requestId;
  res.once("finish",()=>{
    log("REQUEST",req.method+" "+req.url,{
      requestId,status:res.statusCode,durationMs:Math.round((performance.now()-started)*100)/100
    });
  });
  return {requestId,started};
}

export function logError(error,meta={}){
  log("ERROR",error?.message||String(error),{
    ...meta,
    stack:error?.stack?.slice(0,4000),
    code:error?.code,
    status:error?.status
  });
}

export function onError(listener){
  if(typeof listener==="function")errorListeners.add(listener);
  return ()=>errorListeners.delete(listener);
}

loadPersistedLogs();
