/* Timer e cronômetro do Isaac.
   Por texto ou voz: "timer de 10 minutos", "me avisa em 5 minutos de tirar o bolo", "iniciar cronômetro",
   "parar cronômetro", "quanto falta no timer", "cancelar timer".
   Roda no aparelho (funciona sem login). Quando acaba: apito, vibração e aviso. Se a pessoa estiver logada e o timer
   for de 90 s ou mais, o servidor guarda um aviso de reserva (push) para o caso do celular bloquear a tela. */
(function(){
 'use strict';
 const root=typeof window!=='undefined'?window:globalThis;
 const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[?!.;]+/g,' ').replace(/\s+/g,' ').trim();
 const MAX_S=24*3600;

 /* ---------- Entender duração ---------- */
 const UNITS={h:3600,hora:3600,horas:3600,min:60,mins:60,minuto:60,minutos:60,seg:1,segs:1,segundo:1,segundos:1,s:1};
 const WORD={um:1,uma:1,dois:2,duas:2,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10,onze:11,doze:12,treze:13,quatorze:14,quinze:15,dezesseis:16,dezessete:17,dezoito:18,dezenove:19,vinte:20,trinta:30,quarenta:40,cinquenta:50,sessenta:60};
 const NUMTOK='(?:\\d+(?:[.,]\\d+)?|(?:vinte|trinta|quarenta|cinquenta)(?: e (?:um|dois|tres|quatro|cinco|seis|sete|oito|nove))?|'+Object.keys(WORD).join('|')+')';
 const UNITTOK='(?:horas?|hs?|minutos?|mins?|segundos?|segs?|s)';
 const toNum=t=>{
  t=String(t).trim();
  if(/^\d/.test(t))return Number(t.replace(',','.'));
  const m=t.match(/^(vinte|trinta|quarenta|cinquenta) e (\w+)$/);
  if(m)return WORD[m[1]]+WORD[m[2]];
  return WORD[t];
 };
 // Devolve segundos, ou null se não houver duração clara.
 function parseDuration(text){
  let t=' '+norm(text).replace(/(\d),(\d)/g,'$1.$2')+' ';
  let total=0,found=false;
  t=t.replace(/\bmeia hora\b/g,()=>{total+=1800;found=true;return ' '}).replace(/\bmeio minuto\b/g,()=>{total+=30;found=true;return ' '});
  // "1h30", "2h15"
  t=t.replace(/\b(\d{1,2})\s*h\s*(\d{1,2})\b(?!\s*(?:horas?|h\b))/g,(_,h,m)=>{total+=h*3600+m*60;found=true;return ' '});
  const re=new RegExp('(?:^|\\s)('+NUMTOK+')\\s*('+UNITTOK+')(?=\\s|$)(?:\\s+e\\s+(meia|meio))?','g');
  t=t.replace(re,(all,n,u,half)=>{
   const v=toNum(n);const key=u.replace(/^hs?$/,'h').replace(/^mins?$/,'min').replace(/^segs?$/,'seg');
   const sec=UNITS[key]||UNITS[u];
   if(v==null||!sec)return all;
   total+=v*sec+(half?sec/2:0);found=true;return ' ';
  });
  if(!found||!(total>0))return null;
  return Math.round(total);
 }
 function fmtDur(sec){
  sec=Math.round(sec);
  const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60,p=[];
  if(h)p.push(h+(h===1?' hora':' horas'));
  if(m)p.push(m+(m===1?' minuto':' minutos'));
  if(s)p.push(s+(s===1?' segundo':' segundos'));
  return p.length>1?p.slice(0,-1).join(', ')+' e '+p[p.length-1]:(p[0]||'0 segundos');
 }
 const clock=ms=>{
  const s=Math.max(0,Math.floor(ms/1000)),h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60,two=n=>String(n).padStart(2,'0');
  return h?h+':'+two(m)+':'+two(x):two(m)+':'+two(x);
 };

 /* ---------- Entender o pedido ---------- */
 const DUR='(\\d{1,2}\\s*h\\s*\\d{1,2}|'+NUMTOK+'(?:\\s*(?:'+UNITTOK+'))?(?:\\s+e\\s+(?:meia|meio|'+NUMTOK+'))?(?:\\s*(?:'+UNITTOK+'))?(?:\\s+e\\s+'+NUMTOK+'\\s*'+UNITTOK+')?|meia hora|meio minuto)';
 const START_VERB='(?:(?:iniciar|inicia|inicie|comecar|comeca|comece|ligar|liga|ligue|criar|cria|crie|coloca|colocar|coloque|poe|por|ponha|faz|fazer|faca|marca|marcar|marque|programa|programar|programe|define|definir|ative|ativa|ativar|quero|preciso de|me da|abre|abrir)\\s+)?';
 const ART='(?:(?:um|o|uma|a)\\s+)?';
 function labelOf(s){
  s=String(s||'').replace(/^(?:de|do|da|para|pra|que|pro|por|com nome|chamado)\s+/,'').replace(/^(?:eu|me)\s+/,'').replace(/^(?:o|a|os|as|um|uma)\s+/,'').trim();
  return s?s.slice(0,40):'';
 }
 // → {type:'start',seconds,label}|{type:'cancel'}|{type:'status'}|{type:'sw-start'|'sw-stop'|'sw-reset'|'sw-show'|'sw-resume'}|null
 function parse(text){
  const raw=String(text||'');
  if(!raw||raw.length>140)return null;
  const n=norm(raw);
  if(!n)return null;
  if(/^(?:o que|oque|que |qual |quais |quem |como funciona|explica|explique|por que|porque|quando |onde |historia|significado|define o que)/.test(n)&&!/^quanto/.test(n))return null;
  // Cronômetro
  if(/\bcronometr/.test(n)&&n.length<=60){
   if(/\b(?:zera|zerar|zere|reinicia|reiniciar|reinicie|reseta|resetar|limpa|limpar)\b/.test(n))return{type:'sw-reset'};
   if(/\b(?:para|parar|pare|pausa|pausar|pause|encerra|encerrar|encerre|finaliza|finalizar|termina|terminar|desliga|desligar|desligue|cancela|cancelar|cancele|fecha|fechar)\b/.test(n))return{type:'sw-stop'};
   if(/\b(?:continua|continuar|continue|retoma|retomar|retome)\b/.test(n))return{type:'sw-resume'};
   if(/\b(?:quanto|quanto tempo|marca|marcando|passou|mostra|mostrar|veja|ve|status|como esta|ta em|esta em)\b/.test(n))return{type:'sw-show'};
   return{type:'sw-start'};
  }
  // Cancelar / parar timer ou alarme
  if(/^(?:(?:por favor )?(?:cancela|cancelar|cancele|para|parar|pare|desliga|desligar|desligue|apaga|apagar|apague|remove|remover|remova|tira|tirar|encerra|encerrar|encerre|silencia|silenciar|silencie)\s+(?:o |a |os |as |todos os |todas as |esse |este |meu |minha )?(?:timer|timers|temporizador|temporizadores|alarme|alarmes|contagem regressiva|apito|barulho)(?:\s+\w+){0,2})$/.test(n))return{type:'cancel'};
  // Quanto falta
  if(/^(?:quanto(?: tempo)? (?:ainda )?(?:falta|resta|sobra)(?: no| do| pro| para o| pra o| para)?(?: o)?(?: timer| temporizador| alarme)?|quanto tempo (?:tem|tenho) (?:no|do) (?:timer|temporizador)|como esta o (?:timer|temporizador))$/.test(n))return{type:'status'};
  // "timer de 10 minutos", "coloca um temporizador de 1 hora e meia", "timer de 5 min para o ovo"
  let m=n.match(new RegExp('^'+START_VERB+ART+'(?:timer|temporizador|alarme|contagem regressiva|cronometro regressivo)\\s*(?:de|para|pra|por|em|com|ate|:)?\\s*'+DUR+'(?:\\s+(?:para|pra|de|do|da|que)\\s+(.+))?$'));
  if(m){const s=parseDuration(m[1]);if(s)return{type:'start',seconds:s,label:labelOf(m[2])};}
  m=n.match(new RegExp('^(?:contagem regressiva|conta)\\s+(?:de\\s+)?'+DUR+'(?:\\s+(?:para|pra|de|do|da|que)\\s+(.+))?$'));
  if(m){const s=parseDuration(m[1]);if(s)return{type:'start',seconds:s,label:labelOf(m[2])};}
  // "me avisa em 5 minutos", "me lembra daqui a 10 min de tirar o bolo", "avisa daqui a meia hora que o bolo ficou pronto"
  m=n.match(new RegExp('^(?:(?:por favor )?me )?(?:avisa|avise|lembra|lembre|chama|chame|acorda|acorde)(?: me)?\\s+(?:daqui a|daqui|em|depois de|apos|dentro de)\\s+'+DUR+'(?:\\s+(?:de|do|da|para|pra|que|pra eu)\\s+(.+))?$'));
  if(m){const s=parseDuration(m[1]);if(s)return{type:'start',seconds:s,label:labelOf(m[2])};}
  // "me lembra de tirar o bolo em 10 minutos"
  m=n.match(new RegExp('^(?:(?:por favor )?me )?(?:avisa|avise|lembra|lembre)(?: me)?\\s+(?:de|do|da|para|pra|que)\\s+(.+?)\\s+(?:daqui a|daqui|em|depois de|dentro de)\\s+'+DUR+'$'));
  if(m){const s=parseDuration(m[2]);if(s)return{type:'start',seconds:s,label:labelOf(m[1])};}
  // "daqui a 10 minutos me avisa"
  m=n.match(new RegExp('^(?:daqui a|daqui|em|depois de)\\s+'+DUR+'\\s+(?:me\\s+)?(?:avisa|avise|lembra|lembre|chama|chame)(?:\\s+(?:me\\s+)?(?:de|do|da|para|pra|que)\\s+(.+))?$'));
  if(m){const s=parseDuration(m[1]);if(s)return{type:'start',seconds:s,label:labelOf(m[2])};}
  return null;
 }
 root.IsaacTimerParse={parse,parseDuration,fmtDur,clock};
 if(typeof document==='undefined')return; // nos testes só a parte de entender o pedido é usada

 /* ---------- Estado e guarda no aparelho ---------- */
 const KEY='isaac_timers';
 let timers=[];                       // {id,label,endsAt,total,rung,dismissed,srv}
 let sw={startedAt:0,elapsed:0,running:false,on:false};
 const els=new Map();
 let dock,tickId=0,ringId=0,ringUntil=0,keepId=0,ac=null;
 const uid=()=>'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
 function save(){try{localStorage.setItem(KEY,JSON.stringify({timers,sw}))}catch(_){}}
 function load(){
  try{
   const d=JSON.parse(localStorage.getItem(KEY)||'null');
   if(d&&Array.isArray(d.timers))timers=d.timers.filter(t=>t&&t.id&&t.endsAt&&!t.dismissed).slice(0,8);
   if(d&&d.sw&&d.sw.on)sw=Object.assign({startedAt:0,elapsed:0,running:false,on:false},d.sw);
  }catch(_){}
 }
 const swMs=()=>sw.running?sw.elapsed+(Date.now()-sw.startedAt):sw.elapsed;

 /* ---------- Aviso ao acabar ---------- */
 function audio(){
  try{
   ac=ac||new (window.AudioContext||window.webkitAudioContext)();
   if(ac.state==='suspended')ac.resume();
   return ac;
  }catch(_){return null}
 }
 function beep(){
  const a=audio();if(!a)return;
  const t0=a.currentTime;
  for(let i=0;i<3;i++){
   const o=a.createOscillator(),g=a.createGain(),t=t0+i*0.24;
   o.type='sine';o.frequency.value=i===2?1040:880;
   g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(0.4,t+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+0.2);
   o.connect(g);g.connect(a.destination);o.start(t);o.stop(t+0.22);
  }
 }
 function startRinging(){
  ringUntil=Date.now()+45000;
  if(ringId)return;
  const go=()=>{
   if(Date.now()>ringUntil||!timers.some(t=>t.rung&&!t.dismissed)){stopRinging();return}
   beep();try{navigator.vibrate&&navigator.vibrate([300,150,300,150,500])}catch(_){}
  };
  go();ringId=setInterval(go,1700);
 }
 function stopRinging(){if(ringId){clearInterval(ringId);ringId=0}try{navigator.vibrate&&navigator.vibrate(0)}catch(_){}}
 async function notify(t){
  try{
   if(!('Notification' in window)||Notification.permission!=='granted')return;
   const body=t.label?t.label:'O tempo acabou.';
   const reg=navigator.serviceWorker&&await navigator.serviceWorker.getRegistration();
   if(reg&&reg.showNotification)await reg.showNotification('⏰ Timer de '+fmtDur(t.total)+' acabou',{body,tag:'isaac-timer-'+t.id,vibrate:[300,150,300],requireInteraction:true});
   else new Notification('⏰ Timer de '+fmtDur(t.total)+' acabou',{body,tag:'isaac-timer-'+t.id});
  }catch(_){}
 }
 function toast(m){try{window.IsaacApp&&IsaacApp.toast(m)}catch(_){}}
 function ring(t,lateMs){
  if(t.rung)return;
  t.rung=true;save();
  srv('cancel',t);                       // o aviso de reserva do servidor não é mais preciso
  if(lateMs<2*60*1000){startRinging()}
  notify(t);
  toast('⏰ Timer de '+fmtDur(t.total)+' acabou'+(t.label?': '+t.label:'')+'.');
  sync();
 }

 /* ---------- Reserva no servidor (só logado, timers de 90 s ou mais) ---------- */
 function srv(action,t){
  if(!t||!t.srv&&action==='cancel')return;
  try{
   fetch('/api/timer',{method:'POST',headers:window.Isaac&&Isaac.headers?Isaac.headers():{'Content-Type':'application/json'},credentials:'same-origin',
    body:JSON.stringify({action,id:t.id,endsAt:t.endsAt,title:'Timer de '+fmtDur(t.total)+' acabou'+(t.label?': '+t.label:'')})})
   .then(r=>{if(action==='start'&&r.ok){t.srv=true;save();keepAlive()}}).catch(()=>{});
  }catch(_){}
  if(action==='cancel')t.srv=false;
 }
 // Enquanto há um aviso de reserva esperando, um toque leve a cada 4 min evita o servidor gratuito dormir.
 function keepAlive(){
  const need=timers.some(t=>t.srv&&!t.rung);
  if(need&&!keepId)keepId=setInterval(()=>{if(!timers.some(t=>t.srv&&!t.rung)){clearInterval(keepId);keepId=0;return}fetch('/api/health').catch(()=>{})},4*60*1000);
  if(!need&&keepId){clearInterval(keepId);keepId=0}
 }

 /* ---------- Faixa com os contadores ---------- */
 function ensureDock(){
  if(dock)return dock;
  dock=document.createElement('div');
  dock.id='timer-dock';dock.setAttribute('role','status');dock.setAttribute('aria-live','off');
  dock.addEventListener('click',e=>{
   const b=e.target.closest('[data-tact]');if(!b)return;
   const act=b.dataset.tact,id=b.dataset.id;
   if(act==='cancel'||act==='dismiss')removeTimer(id);
   else if(act==='sw-toggle')swToggle();
   else if(act==='sw-reset')swReset(true);
  });
  document.body.appendChild(dock);
  return dock;
 }
 function pill(id,html){
  let p=els.get(id);
  if(!p){p=document.createElement('div');p.className='td-pill';p.innerHTML=html;els.set(id,p);ensureDock().appendChild(p)}
  return p;
 }
 function sync(){
  const live=new Set();
  for(const t of timers){
   live.add(t.id);
   const p=pill(t.id,'<span class="td-time"></span><span class="td-label"></span><button type="button" class="td-x" data-tact="cancel" aria-label="Cancelar timer">×</button>');
   p.querySelector('.td-x').dataset.id=t.id;
   p.classList.toggle('td-done',!!t.rung);
   p.querySelector('.td-label').textContent=t.rung?(t.label?t.label+' · Acabou!':'Acabou!'):(t.label||'');
   p.querySelector('.td-x').dataset.tact=t.rung?'dismiss':'cancel';
   p.querySelector('.td-x').setAttribute('aria-label',t.rung?'Parar o alarme':'Cancelar timer');
   p.querySelector('.td-time').textContent=t.rung?'00:00':clock(t.endsAt-Date.now()+900);
  }
  if(sw.on){
   live.add('sw');
   const p=pill('sw','<span class="td-time"></span><span class="td-label">Cronômetro</span><button type="button" class="td-b" data-tact="sw-toggle" aria-label="Pausar ou continuar">❚❚</button><button type="button" class="td-x" data-tact="sw-reset" aria-label="Parar e fechar o cronômetro">×</button>');
   p.querySelector('.td-time').textContent=clock(swMs());
   const b=p.querySelector('.td-b');b.textContent=sw.running?'❚❚':'▶';
  }
  for(const [id,p] of els)if(!live.has(id)){p.remove();els.delete(id)}
  if(dock)dock.hidden=els.size===0;
  const need=timers.length||(sw.on&&sw.running);
  if(need&&!tickId)tickId=setInterval(tick,250);
  if(!need&&tickId){clearInterval(tickId);tickId=0}
 }
 function tick(){
  const now=Date.now();
  for(const t of timers)if(!t.rung&&now>=t.endsAt)ring(t,now-t.endsAt);
  sync();
 }
 function removeTimer(id){
  const t=timers.find(x=>x.id===id);
  if(t){srv('cancel',t);t.dismissed=true}
  timers=timers.filter(x=>x.id!==id);
  if(!timers.some(x=>x.rung))stopRinging();
  save();sync();keepAlive();
 }

 /* ---------- Ações ---------- */
 function startTimer(seconds,label){
  if(seconds>MAX_S)return 'O timer vai até 24 horas. Diga um tempo menor, por exemplo: “timer de 30 minutos”.';
  if(timers.filter(t=>!t.rung).length>=5)return 'Já tem 5 timers ligados. Cancele um para criar outro.';
  audio();                               // libera o som agora, enquanto a pessoa acabou de tocar na tela
  const t={id:uid(),label:label||'',endsAt:Date.now()+seconds*1000,total:seconds,rung:false,dismissed:false,srv:false};
  timers.push(t);save();sync();
  if(seconds>=90)srv('start',t);
  const at=new Date(t.endsAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  return 'Timer de '+fmtDur(seconds)+(label?' ('+label+')':'')+' iniciado. Termina às '+at+' e eu aviso aqui.'+(seconds>=90&&!Notification_ok()?' Se a tela do celular apagar, o aviso pode atrasar: deixe o Isaac aberto.':'');
 }
 const Notification_ok=()=>{try{return 'Notification' in window&&Notification.permission==='granted'}catch(_){return false}};
 function swStart(){
  if(sw.on&&sw.running)return 'O cronômetro já está rodando: '+clock(swMs())+'.';
  if(sw.on&&!sw.running){sw.running=true;sw.startedAt=Date.now();save();sync();return 'Cronômetro continuando de '+clock(sw.elapsed)+'.'}
  audio();sw={on:true,running:true,startedAt:Date.now(),elapsed:0};save();sync();
  return 'Cronômetro iniciado. Diga “parar cronômetro” quando quiser ver o tempo.';
 }
 function swStop(){
  if(!sw.on)return 'Não há cronômetro ligado. Diga “iniciar cronômetro”.';
  if(sw.running){sw.elapsed=swMs();sw.running=false;save();sync();return 'Cronômetro parado em '+clock(sw.elapsed)+'. Diga “continuar cronômetro” ou “zerar cronômetro”.'}
  return 'O cronômetro já está parado em '+clock(sw.elapsed)+'.';
 }
 function swToggle(){if(sw.on){sw.running?swStop():swStart()}}
 function swReset(close){
  if(!sw.on)return 'Não há cronômetro ligado.';
  const last=clock(swMs());
  if(close){sw={on:false,running:false,startedAt:0,elapsed:0}}else{sw={on:true,running:false,startedAt:0,elapsed:0}}
  save();sync();
  return close?'Cronômetro encerrado em '+last+'.':'Cronômetro zerado (estava em '+last+').';
 }
 function cancelAll(){
  const ringing=timers.some(t=>t.rung);
  const n=timers.length;
  if(!n)return 'Não há timer ligado.';
  for(const t of timers.slice())removeTimer(t.id);
  return ringing?'Alarme parado.':(n===1?'Timer cancelado.':n+' timers cancelados.');
 }
 function status(){
  const live=timers.filter(t=>!t.rung);
  if(!live.length)return timers.length?'O timer já acabou.':'Não há timer ligado. Diga, por exemplo: “timer de 10 minutos”.';
  const now=Date.now();
  return live.map(t=>'Faltam '+fmtDur(Math.max(1,Math.round((t.endsAt-now)/1000)))+' para o timer de '+fmtDur(t.total)+(t.label?' ('+t.label+')':'')+'.').join('\n');
 }
 // Chamado por Isaac.request: devolve a resposta pronta (no formato do servidor) ou null se não for pedido de timer.
 function handle(text){
  const p=parse(text);
  if(!p)return null;
  // "quanto falta" só é do timer se existe timer; "cancelar alarme" só se há algo ligado.
  if(p.type==='status'&&!timers.length)return null;
  let answer;
  switch(p.type){
   case 'start':answer=startTimer(p.seconds,p.label);break;
   case 'cancel':answer=cancelAll();break;
   case 'status':answer=status();break;
   case 'sw-start':answer=swStart();break;
   case 'sw-stop':answer=swStop();break;
   case 'sw-resume':answer=sw.on?swStart():'Não há cronômetro ligado. Diga “iniciar cronômetro”.';break;
   case 'sw-reset':answer=swReset(false);break;
   case 'sw-show':answer=sw.on?'O cronômetro está em '+clock(swMs())+(sw.running?'.':' (parado).'):'Não há cronômetro ligado. Diga “iniciar cronômetro”.';break;
   default:return null;
  }
  return {answer,sources:[],searched:false,provider:'timer-local',engine:'Isaac Core',intent:'TIMER'};
 }

 function init(){
  load();
  const now=Date.now();
  for(const t of timers)if(!t.rung&&now>=t.endsAt)ring(t,now-t.endsAt);
  sync();keepAlive();
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
  // Um toque em qualquer lugar também silencia o alarme que está tocando.
  document.addEventListener('pointerdown',e=>{if(ringId&&!e.target.closest('#timer-dock'))stopRinging()},true);
  root.IsaacTimer={handle,parse,list:()=>timers.slice(),sw:()=>({...sw,ms:swMs()})};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
