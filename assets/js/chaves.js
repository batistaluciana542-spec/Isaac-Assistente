/* Chaves de API do Isaac: quem tem conta cria chaves (isk_...) para usar o Isaac em outros serviços. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const esc=s=>Isaac.esc(s);
 let modal=null,newKey='';

 function build(){
  if(modal)return modal;
  modal=document.createElement('div');
  modal.id='keys-modal';modal.className='keys-modal';modal.hidden=true;
  modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','Chaves de API');
  modal.innerHTML='<div class="keys-card"><div class="keys-head"><h2>Chaves de API</h2><button type="button" id="keys-close" aria-label="Fechar">✕</button></div>'+
   '<p class="keys-lead">Use o Isaac em outros serviços ou programas. Cada chave é sua; apague se vazar.</p>'+
   '<div id="keys-new" class="keys-new" hidden></div>'+
   '<div class="keys-create"><input id="keys-name" type="text" maxlength="40" placeholder="Nome da chave (ex.: meu site)" autocomplete="off"><button type="button" id="keys-add">Criar chave</button></div>'+
   '<div id="keys-error" class="keys-error" hidden></div>'+
   '<div id="keys-list" class="keys-list"></div>'+
   '<details class="keys-docs"><summary>Como usar</summary><pre id="keys-example"></pre><p>Limites por chave: <span id="keys-limits"></span>. A API responde perguntas e pesquisas; lembretes, notas e lista de compras ficam só no app.</p></details></div>';
  document.body.appendChild(modal);
  $('keys-close').addEventListener('click',close);
  modal.addEventListener('click',e=>{if(e.target===modal)close()});
  $('keys-add').addEventListener('click',create);
  $('keys-name').addEventListener('keydown',e=>{if(e.key==='Enter')create()});
  $('keys-list').addEventListener('click',e=>{const b=e.target.closest('[data-revoke]');if(b)revoke(b.dataset.revoke,b.dataset.name)});
  $('keys-example').textContent='curl -X POST '+location.origin+'/v1/chat \\\n  -H "Authorization: Bearer SUA_CHAVE" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"message":"Quem foi Santos Dumont?"}\'';
  return modal;
 }
 function showError(msg){const e=$('keys-error');e.textContent=msg||'';e.hidden=!msg}
 async function api(path,body){
  const r=await fetch(path,{method:body?'POST':'GET',headers:Isaac.headers(),body:body?JSON.stringify(body):undefined});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||d.ok===false)throw new Error(d.error||'Não foi possível concluir agora.');
  return d;
 }
 function fmt(iso){try{return new Date(iso).toLocaleDateString('pt-BR')}catch(_){return ''}}
 async function refresh(){
  const list=$('keys-list');
  if(!Isaac.userToken()){list.innerHTML='<p class="keys-empty">Entre na sua conta para criar chaves.</p>';$('keys-add').disabled=true;return}
  $('keys-add').disabled=false;
  try{
   const d=await api('/api/keys');
   if(d.limits)$('keys-limits').textContent=d.limits.perMinute+' por minuto e '+d.limits.perDay+' por dia';
   list.innerHTML=d.keys.length?d.keys.map(k=>'<div class="keys-item"><div><b>'+esc(k.name)+'</b><div class="keys-meta"><code>'+esc(k.prefix)+'</code> · criada em '+esc(fmt(k.createdAt))+' · '+k.uses+' uso(s)'+(k.lastUsedAt?' · último: '+esc(fmt(k.lastUsedAt)):'')+'</div></div><button type="button" class="keys-del" data-revoke="'+esc(k.id)+'" data-name="'+esc(k.name)+'">Apagar</button></div>').join(''):'<p class="keys-empty">Você ainda não criou nenhuma chave.</p>';
  }catch(e){list.innerHTML='';showError(e.message)}
 }
 async function create(){
  showError('');
  try{
   const d=await api('/api/keys',{name:$('keys-name').value.trim()});
   newKey=d.key;$('keys-name').value='';
   const box=$('keys-new');
   box.hidden=false;
   box.innerHTML='<b>Sua nova chave (aparece só agora):</b><code id="keys-secret"></code><button type="button" id="keys-copy">Copiar</button>';
   $('keys-secret').textContent=newKey;
   $('keys-copy').addEventListener('click',async()=>{const ok=await Isaac.copyText(newKey);$('keys-copy').textContent=ok?'Copiado!':'Copie manualmente'});
   $('keys-example').textContent=$('keys-example').textContent.replace('SUA_CHAVE',newKey).replace(/Bearer isk_\S+/,'Bearer '+newKey);
   await refresh();
  }catch(e){showError(e.message)}
 }
 async function revoke(id,name){
  if(!confirm('Apagar a chave "'+name+'"? Quem usa essa chave deixa de ter acesso.'))return;
  showError('');
  try{await api('/api/keys/revoke',{id});await refresh()}catch(e){showError(e.message)}
 }
 function open(){build();modal.hidden=false;showError('');$('keys-new').hidden=true;newKey='';refresh()}
 function close(){if(modal){modal.hidden=true;newKey='';const ex=$('keys-example');if(ex)ex.textContent=ex.textContent.replace(/Bearer isk_\S+/,'Bearer SUA_CHAVE')}}
 Isaac.openKeys=open;
 document.addEventListener('click',e=>{
  const t=e.target.closest('[data-action="open-keys"]');
  if(t){const m=$('account-menu');if(m)m.classList.add('hidden');open()}
 });
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&modal&&!modal.hidden)close()});
})();
