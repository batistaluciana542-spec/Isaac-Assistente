/* Balão da conversa por voz: aparece sobre a barra de mensagem enquanto o Isaac escuta, pensa ou fala.
   Escutando: anéis pulsando. Falando: barrinhas dançando. Pensando: gira. Tocar no balão encerra a conversa. */
(function(){
 'use strict';
 let el=null;
 const LABELS={listening:'Ouvindo…',thinking:'Pensando…',speaking:'Falando…'};
 function build(){
  if(el)return el;
  el=document.createElement('button');
  el.type='button';el.id='voice-bubble';el.hidden=true;el.dataset.state='idle';
  el.setAttribute('aria-label','Encerrar a conversa por voz');
  el.innerHTML='<span class="vb-orb"><i class="vb-ring"></i><i class="vb-ring vb-ring2"></i><span class="vb-core"><b></b><b></b><b></b><b></b><b></b></span></span><span class="vb-label"></span>';
  el.addEventListener('click',()=>{try{window.IsaacVoice&&window.IsaacVoice.toggleInline()}catch(_){}});
  document.body.appendChild(el);
  return el;
 }

 /* Pulsar com a força da voz: mede o volume do microfone enquanto escuta e passa para o CSS (--vb-level, de 0 a 1).
    O microfone só é aberto um instante DEPOIS de o reconhecimento de voz começar. Se o reconhecimento
    deixar de ouvir justo quando o medidor ouviu você falando alto, o efeito se desliga sozinho e fica desligado. */
 const OFF_KEY='isaac_meter_off';
 let mPeak=0,mStream=null,mCtx=null,mAn=null,mRaf=0,mTimer=0,mFloor=0.01,mLevel=0,loudMs=0,lastT=0;
 const meterAllowed=()=>{try{return localStorage.getItem(OFF_KEY)!=='1'&&!/Android/i.test(navigator.userAgent)&&!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia)}catch(_){return false}};
 function stopMeter(){
  clearTimeout(mTimer);if(mRaf)cancelAnimationFrame(mRaf);mRaf=0;
  try{if(mStream)mStream.getTracks().forEach(t=>t.stop())}catch(_){}mStream=null;
  try{if(mCtx)mCtx.close()}catch(_){}mCtx=null;mAn=null;mLevel=0;loudMs=0;mPeak=0;
  if(el){el.style.removeProperty('--vb-level');el.classList.remove('vb-live')}
 }
 function startMeter(){
  stopMeter();
  if(!meterAllowed())return;
  mTimer=setTimeout(async()=>{
   try{
    if(!el||el.dataset.state!=='listening')return;
    mStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
    if(!el||el.dataset.state!=='listening'){stopMeter();return}
    const AC=window.AudioContext||window.webkitAudioContext;mCtx=new AC();
    if(mCtx.state==='suspended')await mCtx.resume();
    mAn=mCtx.createAnalyser();mAn.fftSize=512;mAn.smoothingTimeConstant=0.6;
    mCtx.createMediaStreamSource(mStream).connect(mAn);
    const buf=new Uint8Array(mAn.fftSize);lastT=performance.now();
    el.classList.add('vb-live');
    const tick=t=>{
     if(!mAn)return;
     mAn.getByteTimeDomainData(buf);
     let sum=0;for(let i=0;i<buf.length;i++){const v=(buf[i]-128)/128;sum+=v*v}
     const rms=Math.sqrt(sum/buf.length);
     mFloor=mFloor*0.97+Math.min(rms,0.05)*0.03;
     const target=Math.max(0,Math.min(1,(rms-mFloor*1.5)/0.1));
     mLevel+= (target>mLevel?0.5:0.12)*(target-mLevel);
     if(mLevel>mPeak)mPeak=mLevel;
     if(mLevel>0.35)loudMs+=t-lastT;
     lastT=t;
     el.style.setProperty('--vb-level',mLevel.toFixed(3));
     mRaf=requestAnimationFrame(tick);
    };
    mRaf=requestAnimationFrame(tick);
   }catch(_){stopMeter()}
  },700);
 }
 window.IsaacVoiceMeter={live:()=>!!mAn,peak:()=>mPeak};
 const ERR={'not-allowed':'Microfone bloqueado. Libere a permissão do microfone no navegador.','service-not-allowed':'Microfone bloqueado. Libere a permissão do microfone no navegador.','audio-capture':'Não encontrei um microfone neste aparelho.','network':'O reconhecimento de voz precisa de internet.'};
 document.addEventListener('isaac-voice-text',e=>{if(el&&!el.hidden&&el.dataset.state==='listening')el.querySelector('.vb-label').textContent='“'+String(e.detail).slice(-60)+'”'});
 document.addEventListener('isaac-voice-error',e=>{
  // Qualquer erro do reconhecimento com o medidor ativo: o medidor é o suspeito. Desliga de vez.
  if(mStream&&e.detail!=='no-speech'){try{localStorage.setItem(OFF_KEY,'1')}catch(_){}stopMeter()}
  if(e.detail==='no-speech'&&mStream&&loudMs>500){try{localStorage.setItem(OFF_KEY,'1')}catch(_){}stopMeter();if(window.IsaacApp)IsaacApp.toast('Desliguei o pulsar com a força da voz para ele não atrapalhar a escuta.');return}
  const m=ERR[e.detail];if(m&&window.IsaacApp)IsaacApp.toast(m)});
 document.addEventListener('isaac-voice',e=>{
  const st=(e.detail&&e.detail.state)||e.detail;const txt=e.detail&&e.detail.text;const b=build();
  if(!LABELS[st]){stopMeter();b.hidden=true;b.dataset.state='idle';return}
  const prev=b.dataset.state;b.dataset.state=st;b.hidden=false;
  if(st==='listening'){if(prev!=='listening')startMeter()}else stopMeter();
  let label=LABELS[st];
  if(txt){const t=String(txt).replace(/\s+/g,' ').trim();label=t.charAt(0).toUpperCase()+t.slice(1);if(!/[.…]$/.test(label))label+='…'}
  b.querySelector('.vb-label').textContent=label.slice(0,70);
 });
})();
