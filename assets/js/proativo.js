(function(){
 const seen=new Set();
 const seenMessages=new Map();
 let toastTimer=null;
 /* Avisos de lembrete: faixa dentro do app + notificação do navegador (se a pessoa ligou). */
 const NKEY='isaac_notify';
 const wants=()=>{try{return localStorage.getItem(NKEY)==='on'}catch(_){return false}};
 const canNotify=()=>'Notification' in window&&Notification.permission==='granted'&&wants();
 function banner(message){
  let box=document.getElementById('isaac-aviso');
  if(!box){box=document.createElement('div');box.id='isaac-aviso';box.setAttribute('role','status');document.body.appendChild(box)}
  const el=document.createElement('div');el.className='isaac-aviso-item';el.textContent=message;
  const x=document.createElement('button');x.type='button';x.textContent='✕';x.setAttribute('aria-label','Fechar aviso');x.addEventListener('click',()=>el.remove());el.appendChild(x);
  box.appendChild(el);setTimeout(()=>el.remove(),30000);
 }
 function notify(message,id){
  banner(message);
  if(canNotify()){try{new Notification('Isaac',{body:message,tag:String(id||message),icon:'/favicon.ico'})}catch(_){}}
  try{if(navigator.vibrate)navigator.vibrate([120,60,120])}catch(_){}
 }
 window.Isaac=window.Isaac||{};
 Isaac.notifyState=()=>!('Notification' in window)?'sem-suporte':Notification.permission==='denied'?'bloqueado':(wants()&&Notification.permission==='granted')?'on':'off';
 const b64=s=>{const pad='='.repeat((4-s.length%4)%4),raw=atob((s+pad).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,c=>c.charCodeAt(0))};
 async function pushOn(){
  try{
   if(!('serviceWorker' in navigator)||!('PushManager' in window))return false;
   const reg=await navigator.serviceWorker.ready;
   const k=(await (await fetch('/api/push/key')).json()).key;
   let sub=await reg.pushManager.getSubscription();
   if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64(k)});
   const r=await fetch('/api/push/subscribe',{method:'POST',headers:Isaac.headers?Isaac.headers():{'Content-Type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})});
   return r.ok;
  }catch(_){return false}
 }
 async function pushOff(){
  try{
   const reg=await navigator.serviceWorker.ready,sub=await reg.pushManager.getSubscription();
   if(sub){await fetch('/api/push/unsubscribe',{method:'POST',headers:Isaac.headers?Isaac.headers():{'Content-Type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})}).catch(()=>{});await sub.unsubscribe()}
  }catch(_){}
 }
 Isaac.pushActive=async()=>{try{const reg=await navigator.serviceWorker.ready;return !!(await reg.pushManager.getSubscription())&&wants()}catch(_){return false}};
 Isaac.setNotify=async on=>{
  if(!('Notification' in window))return 'sem-suporte';
  if(!on){try{localStorage.setItem(NKEY,'off')}catch(_){}await pushOff();return 'off'}
  let perm=Notification.permission;
  if(perm==='default')perm=await Notification.requestPermission();
  if(perm!=='granted')return perm==='denied'?'bloqueado':'off';
  try{localStorage.setItem(NKEY,'on')}catch(_){}
  const pushed=await pushOn();
  try{new Notification('Isaac',{body:pushed?'Avisos ligados. Vou te lembrar na hora marcada, mesmo com o app fechado.':'Avisos ligados. Vou te lembrar na hora marcada (com o Isaac aberto no navegador).',tag:'isaac-ligado'})}catch(_){}
  return 'on';
 };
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
  // Só lembretes e compromissos viram aviso na tela; nada de perguntas automáticas.
  if(/^event:/.test(String(item.id)))notify(message,item.id);
  // Palpites automáticos não falam sozinhos.
  // A voz só deve ser acionada por uma resposta normal do Isaac, nunca por um evento proativo em segundo plano.
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('PALPITE','Aviso proativo exibido sem iniciar voz automaticamente.');
 }
 async function poll(){
  if(document.hidden&&!canNotify())return; // aba escondida sem avisos ligados: não gasta bateria nem dados
  try{
   const r=await fetch('/api/proactive',{cache:'no-store',credentials:'same-origin',headers:window.Isaac&&Isaac.headers?Isaac.headers():{}});
   if(!r.ok)return;
   const data=await r.json();
   for(const item of (data.items||[]).slice().reverse())show(item);
  }catch(_){}
 }
 poll();
 setInterval(poll,10000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
})();
