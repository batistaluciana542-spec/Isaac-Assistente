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
 document.addEventListener('isaac-voice',e=>{
  const st=e.detail;const b=build();
  if(!LABELS[st]){b.hidden=true;b.dataset.state='idle';return}
  b.dataset.state=st;b.hidden=false;b.querySelector('.vb-label').textContent=LABELS[st];
 });
})();
