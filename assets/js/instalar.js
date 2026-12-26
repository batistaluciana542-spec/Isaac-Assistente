/* Instalar o Isaac como app (PWA): registra o service worker e mostra "Instalar o app" quando o navegador permitir. */
(function(){
 'use strict';
 let deferred=null;
 const btn=()=>document.getElementById('install-app');
 const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
 if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{})})}
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;if(btn()&&!standalone())btn().hidden=false});
 window.addEventListener('appinstalled',()=>{deferred=null;if(btn())btn().hidden=true});
 // iPhone/iPad não têm o botão automático: mostra o passo a passo.
 const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)&&!standalone();
 document.addEventListener('DOMContentLoaded',()=>{if(ios&&btn())btn().hidden=false});
 document.addEventListener('click',async e=>{
  if(!e.target.closest('[data-action="install-app"]'))return;
  if(deferred){deferred.prompt();try{await deferred.userChoice}catch(_){}deferred=null;btn().hidden=true;return}
  if(ios)alert('No iPhone: toque no botão Compartilhar do Safari e depois em "Adicionar à Tela de Início".');
 });
})();
