(function(){
 const seen=new Set();
 const seenMessages=new Map();
 let toastTimer=null;
 function esc(s){return String(s??'').replace(/[&<>]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]))}
 function show(item){
  if(!item||!item.id||seen.has(item.id))return;
  seen.add(item.id);
  const message=String(item.message||'').trim();
  if(!message)return;
  const normalizedMessage=message.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  const lastSeen=seenMessages.get(normalizedMessage)||0;
  if(lastSeen&&Date.now()-lastSeen<120000)return;
  seenMessages.set(normalizedMessage,Date.now());
  if(seenMessages.size>100){
    const cutoff=Date.now()-120000;
    for(const [key,time] of seenMessages)if(time<cutoff)seenMessages.delete(key);
  }
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('PALPITE',message);
  // Palpites automáticos não falam sozinhos.
  // A voz só deve ser acionada por uma resposta normal do Isaac, nunca por um evento proativo em segundo plano.
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('PALPITE','Aviso proativo exibido sem iniciar voz automaticamente.');
 }
 async function poll(){
  if(document.hidden)return; // aba escondida: não gasta bateria nem dados
  try{
   const r=await fetch('/api/proactive',{cache:'no-store',credentials:'same-origin',headers:window.Isaac&&Isaac.headers?Isaac.headers():{}});
   if(!r.ok)return;
   const data=await r.json();
   for(const item of (data.items||[]).slice().reverse())show(item);
  }catch(_){}
 }
 poll();
 setInterval(poll,10000);
})();
