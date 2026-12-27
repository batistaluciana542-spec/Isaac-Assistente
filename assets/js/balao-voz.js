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
 const ERR={'not-allowed':'Microfone bloqueado. Libere a permissão do microfone no navegador.','service-not-allowed':'Microfone bloqueado. Libere a permissão do microfone no navegador.','audio-capture':'Não encontrei um microfone neste aparelho.','network':'O reconhecimento de voz precisa de internet.'};
 document.addEventListener('isaac-voice-text',e=>{if(el&&!el.hidden&&el.dataset.state==='listening')el.querySelector('.vb-label').textContent='“'+String(e.detail).slice(-60)+'”'});
 document.addEventListener('isaac-voice-error',e=>{const m=ERR[e.detail];if(m&&window.IsaacApp)IsaacApp.toast(m)});
 document.addEventListener('isaac-voice',e=>{
  const st=(e.detail&&e.detail.state)||e.detail;const txt=e.detail&&e.detail.text;const b=build();
  if(!LABELS[st]){b.hidden=true;b.dataset.state='idle';return}
  b.dataset.state=st;b.hidden=false;
  let label=LABELS[st];
  if(txt){const t=String(txt).replace(/\s+/g,' ').trim();label=t.charAt(0).toUpperCase()+t.slice(1);if(!/[.…]$/.test(label))label+='…'}
  b.querySelector('.vb-label').textContent=label.slice(0,70);
 });
})();
