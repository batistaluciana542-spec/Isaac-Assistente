const MAX_LOGS=1000;
const logs=[];
const errorListeners=new Set();

function safe(value){
  if(value===undefined)return "";
  if(value===null)return null;
  if(typeof value==="string")return value.length>3000?value.slice(0,3000)+"…":value;
  try{
    const text=JSON.stringify(value);
    return text.length>6000?text.slice(0,6000)+"…":JSON.parse(text);
  }catch{return String(value);}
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
  return entry;
}

export function getLogs(limit=300){
  const n=Math.max(1,Math.min(Number(limit)||300,MAX_LOGS));
  return logs.slice(-n);
}

export function clearLogs(){logs.length=0;}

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
  const entry=log("ERROR",error?.message||String(error),{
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
