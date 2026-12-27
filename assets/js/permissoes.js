/* Configurações → Permissão do microfone.
   Ao tocar, chama getUserMedia: o navegador mostra o pedido de permissão (igual quando o Isaac usa o microfone).
   Se a permissão já foi negada antes, o navegador não deixa pedir de novo: mostramos como liberar. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const TEXTS={
  granted:['Permitido','Microfone liberado. Você já pode falar com o Isaac.','border-emerald-500/50 text-emerald-300'],
  prompt:['Não pedido','Toque para o navegador pedir a permissão.','border-amber-500/50 text-amber-300'],
  denied:['Bloqueado','Bloqueado no navegador. Toque para ver como liberar.','border-red-500/50 text-red-300'],
  unsupported:['Sem suporte','Este navegador não permite usar o microfone aqui.','border-[#333537] text-[#c4c7c5]']
 };
 let current='prompt';
 function paint(st){
  current=st;
  const t=TEXTS[st]||TEXTS.prompt;
  const badge=$('mic-permission-badge'),msg=$('mic-permission-status');
  if(!badge||!msg)return;
  badge.textContent=t[0];badge.className='text-[11px] px-2 py-0.5 rounded-full border '+t[2];
  msg.textContent=t[1];
 }
 async function read(){
  if(!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia))return paint('unsupported');
  try{
   const q=await navigator.permissions.query({name:'microphone'});
   paint(q.state);
   q.onchange=()=>paint(q.state);
  }catch(_){paint('prompt')} // alguns navegadores (Safari) não informam o estado
 }
 const toast=m=>{try{window.IsaacApp&&IsaacApp.toast(m)}catch(_){}};
 async function ask(){
  if(!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia)){paint('unsupported');return toast('Este navegador não permite usar o microfone.')}
  if(!window.isSecureContext){return toast('O microfone só funciona em conexão segura (https).')}
  try{
   const stream=await navigator.mediaDevices.getUserMedia({audio:true}); // aqui o navegador mostra o pedido de permissão
   stream.getTracks().forEach(t=>t.stop());
   paint('granted');toast('Microfone liberado!');
  }catch(err){
   const name=err&&err.name;
   if(name==='NotAllowedError'||name==='SecurityError'){
    paint('denied');
    toast('Para liberar: toque no cadeado ao lado do endereço do site, Permissões, Microfone, Permitir.');
   }else if(name==='NotFoundError'||name==='OverconstrainedError'){
    toast('Não encontrei um microfone neste aparelho.');
   }else toast('Não consegui acessar o microfone agora.');
  }
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#mic-permission-btn');
  if(!b)return;
  e.preventDefault();ask();
 });
 document.addEventListener('click',e=>{ // ao abrir as configurações, atualiza o estado
  if(e.target.closest&&e.target.closest('[data-action="open-settings"]'))read();
 });
 read();
})();
