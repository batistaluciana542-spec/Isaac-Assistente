/* Notícias do dia: manchetes de fontes abertas (G1 / Google Notícias). */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const esc=s=>Isaac.esc(s);
 let modal=null;
 function build(){
  if(modal)return modal;
  modal=document.createElement('div');modal.className='keys-modal';modal.hidden=true;
  modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-label','Notícias');
  modal.innerHTML='<div class="keys-card nw-card"><div class="keys-head"><h2>Notícias</h2><button type="button" id="nw-close" aria-label="Fechar">✕</button></div><div id="nw-list" class="mc-list"></div></div>';
  document.body.appendChild(modal);
  $('nw-close').addEventListener('click',close);
  modal.addEventListener('click',e=>{if(e.target===modal)close()});
  return modal;
 }
 async function load(){
  const list=$('nw-list');list.innerHTML='<p class="keys-empty">Buscando as manchetes…</p>';
  try{
   const r=await fetch('/api/noticias',{headers:Isaac.headers()});
   const d=await r.json();
   const items=d.items||[];
   list.innerHTML=items.length?items.map((n,i)=>'<a class="nw-item'+(n.image?' nw-has-img':'')+'" href="'+esc(n.url)+'" target="_blank" rel="noopener noreferrer">'+(n.image?'<img class="nw-img" src="'+esc(n.image)+'" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">':'')+'<span class="nw-txt"><span>'+esc(n.title)+'</span>'+(n.source?'<small>'+esc(n.source)+'</small>':'')+'</span></a>').join(''):'<p class="keys-empty">Não consegui buscar as notícias agora. Tente de novo em instantes.</p>';
  }catch(_){list.innerHTML='<p class="keys-empty">Sem conexão para buscar as notícias.</p>'}
 }
 function open(){build();modal.hidden=false;load()}
 function close(){if(modal)modal.hidden=true}
 document.addEventListener('click',e=>{if(e.target.closest('[data-action="open-news"]'))open()});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&modal&&!modal.hidden)close()});
})();
