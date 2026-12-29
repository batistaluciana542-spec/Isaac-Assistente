/* Cartão "Clima" da tela inicial: mostra a temperatura de agora no lugar do texto fixo.
   Só usa a localização se o navegador JÁ foi liberado antes (não pede permissão ao abrir o app).
   Fica guardado só um resumo (temperatura, condição, cidade) por 30 min, neste aparelho. */
(function(){
 'use strict';
 const KEY='isaac_wx',FRESH=30*60*1000,MIN_GAP=10*60*1000;
 let lastTry=0,busy=false;
 const $=id=>document.getElementById(id);
 const EMOJI=c=>c===0||c===1?'☀️':c===2?'⛅':c===3?'☁️':c===45||c===48?'🌫️':(c>=51&&c<=67)||(c>=80&&c<=82)?'🌧️':c>=71&&c<=77?'❄️':c>=95?'⛈️':'⛅';
 function paint(w){
  const sub=$('weather-card-sub'),ic=$('weather-card-icon');
  if(!sub||!w)return;
  sub.textContent=w.temp+'°C, '+w.text+(w.place?' em '+w.place:'');
  if(ic)ic.textContent=EMOJI(w.code);
 }
 function cached(){
  try{const w=JSON.parse(localStorage.getItem(KEY)||'null');return w&&Date.now()-w.ts<FRESH?w:null}catch(_){return null}
 }
 async function allowed(){
  try{
   if(!navigator.geolocation||!navigator.permissions)return false;
   return (await navigator.permissions.query({name:'geolocation'})).state==='granted';
  }catch(_){return false}
 }
 function position(){
  return new Promise(res=>{
   navigator.geolocation.getCurrentPosition(p=>res({lat:p.coords.latitude,lon:p.coords.longitude}),()=>res(null),{enableHighAccuracy:false,timeout:8000,maximumAge:10*60*1000});
  });
 }
 async function refresh(force){
  if(busy)return;
  const c=cached();
  if(c)paint(c);
  if(!force&&(c||Date.now()-lastTry<MIN_GAP))return;
  busy=true;lastTry=Date.now();
  try{
   if(!(await allowed()))return;
   const geo=await position();
   if(!geo)return;
   const r=await fetch('/api/clima',{method:'POST',headers:window.Isaac&&Isaac.headers?Isaac.headers():{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({geo})});
   const j=await r.json().catch(()=>null);
   if(!r.ok||!j||!j.ok)return;
   const w={temp:j.temp,text:j.text,place:j.place||'',code:j.code,ts:Date.now()};
   try{localStorage.setItem(KEY,JSON.stringify(w))}catch(_){}
   paint(w);
  }catch(_){}finally{busy=false}
 }
 function init(){
  if(!$('weather-card-sub'))return;
  refresh(false);
  // Se a pessoa acabou de liberar a localização (perguntando o clima), atualiza o cartão.
  window.addEventListener('isaac-geo',()=>setTimeout(()=>refresh(true),1500));
  // Ao voltar para o app ou abrir uma conversa nova, confere se os dados ainda estão frescos.
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(false)});
  const ws=$('welcome-screen');
  if(ws)new MutationObserver(()=>{if(!ws.classList.contains('hidden'))refresh(false)}).observe(ws,{attributes:true,attributeFilter:['class']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
