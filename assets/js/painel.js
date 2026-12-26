/* Painel "Minhas coisas": lembretes/tarefas, lista de compras e notas guardadas na conta. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const esc=s=>Isaac.esc(s);
 let modal=null,tab='tasks',data={tasks:[],shopping:[],notes:[]};

 function build(){
  if(modal)return modal;
  modal=document.createElement('div');
  modal.className='keys-modal';modal.hidden=true;modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','Minhas coisas');
  modal.innerHTML='<div class="keys-card"><div class="keys-head"><h2>Minhas coisas</h2><button type="button" id="mc-close" aria-label="Fechar">✕</button></div>'+
   '<div class="mc-tabs" role="tablist"><button type="button" data-tab="tasks" class="mc-tab">Lembretes</button><button type="button" data-tab="shopping" class="mc-tab">Compras</button><button type="button" data-tab="notes" class="mc-tab">Notas</button></div>'+
   '<button type="button" id="mc-notify" class="mc-notify"></button><div id="mc-error" class="keys-error" hidden></div><div id="mc-list" class="mc-list"></div>'+
   '<p class="keys-lead" style="margin-top:.8rem">Para adicionar, peça no chat: “me lembre amanhã às 9h de…”, “adicione na lista de compras: arroz” ou “anote que…”.</p></div>';
  document.body.appendChild(modal);
  $('mc-close').addEventListener('click',close);
  modal.addEventListener('click',e=>{
   if(e.target===modal)return close();
   const t=e.target.closest('[data-tab]');if(t){tab=t.dataset.tab;render();return}
   if(e.target.closest('#mc-notify')){const st=Isaac.notifyState();if(st==='bloqueado'||st==='sem-suporte')return;Isaac.setNotify(st!=='on').then(notifyLabel);return}
   const a=e.target.closest('[data-op]');if(a)act(a.dataset.op,a.dataset.id);
  });
  return modal;
 }
 const NLABEL={'on':'🔔 Avisos ligados (também com o app fechado) — toque para desligar','off':'🔕 Avisos desligados — toque para ligar','bloqueado':'🔕 Avisos bloqueados no navegador (libere nas configurações do site)','sem-suporte':'🔕 Este navegador não suporta avisos'};
 function notifyLabel(){const b=$('mc-notify');if(!b)return;const st=Isaac.notifyState?Isaac.notifyState():'sem-suporte';b.textContent=NLABEL[st]||NLABEL.off;b.dataset.state=st}
 function err(m){const e=$('mc-error');e.textContent=m||'';e.hidden=!m}
 async function call(path,body){
  const r=await fetch(path,{method:body?'POST':'GET',headers:Isaac.headers(),body:body?JSON.stringify(body):undefined});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||d.ok===false)throw new Error(d.error||'Não foi possível concluir agora.');
  return d;
 }
 function dateLabel(t){
  if(!t.date)return '';
  const [y,m,d]=t.date.split('-');
  return ' · '+d+'/'+m+(t.time?' às '+t.time:'');
 }
 function render(){
  modal.querySelectorAll('.mc-tab').forEach(b=>b.classList.toggle('on',b.dataset.tab===tab));
  const list=$('mc-list'),items=data[tab]||[];
  if(!items.length){list.innerHTML='<p class="keys-empty">'+({tasks:'Nenhum lembrete ainda.',shopping:'A lista de compras está vazia.',notes:'Nenhuma nota ainda.'})[tab]+'</p>';return}
  list.innerHTML=items.map(it=>{
   const text=tab==='tasks'?it.title+dateLabel(it):tab==='shopping'?it.text:it.text;
   const box=tab==='notes'?'':'<button type="button" class="mc-check'+(it.done?' on':'')+'" data-op="toggle" data-id="'+esc(it.id)+'" aria-label="Marcar como feito">'+(it.done?'✓':'')+'</button>';
   return '<div class="mc-item'+(it.done?' done':'')+'">'+box+'<div class="mc-text">'+esc(text)+'</div><button type="button" class="mc-del" data-op="delete" data-id="'+esc(it.id)+'" aria-label="Apagar">🗑</button></div>';
  }).join('');
 }
 async function load(){
  err('');
  if(!Isaac.userToken()){data={tasks:[],shopping:[],notes:[]};render();err('Entre na sua conta para ver o que você guardou.');return}
  try{data=await call('/api/minhas-coisas');render()}catch(e){err(e.message)}
 }
 async function act(op,id){
  err('');
  try{await call('/api/minhas-coisas/acao',{kind:tab,id,op});await load()}catch(e){err(e.message)}
 }
 function open(){build();modal.hidden=false;notifyLabel();load()}
 function close(){if(modal)modal.hidden=true}
 document.addEventListener('click',e=>{
  const t=e.target.closest('[data-action="open-panel"]');
  if(t){if(window.innerWidth<768){const sb=$('sidebar');}open()}
 });
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&modal&&!modal.hidden)close()});
})();
