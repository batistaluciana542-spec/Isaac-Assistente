export function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}

export async function withTimeout(fn,timeout=12000){
  let timer;
  const timeoutPromise=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Object.assign(new Error("TIMEOUT"),{code:"TIMEOUT",status:408})),timeout);
  });
  try{return await Promise.race([Promise.resolve().then(()=>fn()),timeoutPromise]);}
  finally{clearTimeout(timer);}
}

export async function withRetry(fn,{retries=2,timeout=12000,baseDelay=500,shouldRetry}={}){
  let lastError;
  for(let attempt=0;attempt<=retries;attempt++){
    try{return await withTimeout(fn,timeout);}
    catch(error){
      lastError=error;
      const status=Number(error?.status||error?.statusCode||0);
      const retryable=typeof shouldRetry==="function"
        ? shouldRetry(error,attempt)
        : (!status||status===408||status===425||status===429||status>=500);
      if(!retryable||attempt>=retries)break;
      const retryAfter=Number(error?.retryAfterMs||0);
      const delay=retryAfter>0?Math.min(retryAfter,15000):Math.min(baseDelay*Math.pow(2,attempt)+Math.floor(Math.random()*250),10000);
      await sleep(delay);
    }
  }
  throw lastError||new Error("Operação falhou.");
}

export function httpError(status,message,extra={}){
  const e=new Error(message||("HTTP "+status));
  e.status=status;
  Object.assign(e,extra);
  return e;
}

export function isRetryableStatus(status){
  const n=Number(status);
  return !n||n===408||n===425||n===429||n>=500;
}

export function safeFallback(message="Não consegui concluir essa operação agora. O restante do Isaac continua disponível."){
  return {ok:false,fallback:true,message};
}
