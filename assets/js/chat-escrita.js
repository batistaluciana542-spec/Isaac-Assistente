(function(){
 const panel=document.getElementById('isaacWritingModePanel');
 const openButton=document.getElementById('isaacWritingModeButton');
 const closeButton=document.getElementById('isaacWritingModeClose');
 const composer=document.getElementById('isaacWritingComposer');
 const sendButton=document.getElementById('isaacWritingSend');
 const conversation=document.getElementById('isaacWritingConversation');
 if(!panel||!openButton||!closeButton||!composer||!sendButton||!conversation)return;
 let busy=false;
 const sessionKey='isaac-session-id';
 const sessionId=localStorage.getItem(sessionKey)||crypto.randomUUID();
 localStorage.setItem(sessionKey,sessionId);
 conversation.setAttribute('role','log');
 conversation.setAttribute('aria-live','polite');

 const SUGGESTIONS=['Quanto é 25 vezes 4?','Quem foi Santos Dumont?','Como funciona um ventilador?'];

 function el(tag,className,text){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(text!==undefined)node.textContent=text;
  return node;
 }
 function scrollDown(){conversation.scrollTop=conversation.scrollHeight}
 function clock(){return new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}
 function seconds(ms){return (ms/1000).toFixed(ms<10000?1:0).replace('.',',')+' s'}
 function hostOf(url){try{return new URL(url).hostname.replace(/^www\./,'')}catch(_){return ''}}

 function addMessage(role,text){
  const node=el('div','isaac-writing-msg '+(role==='user'?'isaac-writing-user':'isaac-writing-isaac'),String(text||''));
  conversation.appendChild(node);
  scrollDown();
  return node;
 }
 function addStatus(text){
  const node=el('div','isaac-writing-status',String(text||''));
  conversation.appendChild(node);
  scrollDown();
  return node;
 }
 function addUserMessage(text){
  const node=el('div','isaac-writing-msg isaac-writing-user');
  node.appendChild(el('div','isaac-body',String(text||'')));
  node.appendChild(el('div','isaac-time',clock()));
  conversation.appendChild(node);
  scrollDown();
 }
 function addWelcome(){
  const box=el('div','isaac-welcome');
  box.appendChild(el('div','isaac-welcome-orb'));
  box.appendChild(el('div','isaac-welcome-title','Oi, eu sou o Isaac'));
  box.appendChild(el('div','isaac-welcome-text','Pergunte, peça um cálculo ou uma pesquisa. Você acompanha cada etapa que eu faço.'));
  const chips=el('div','isaac-chips');
  for(const text of SUGGESTIONS){
   const chip=el('button','isaac-chip',text);
   chip.type='button';
   chip.addEventListener('click',()=>{composer.value=text;send()});
   chips.appendChild(chip);
  }
  box.appendChild(chips);
  conversation.appendChild(box);
 }

 /* Uma resposta do Isaac: cartão de etapas (ao vivo) + texto final + ações. */
 function createTurn(){
  const root=el('div','isaac-writing-msg isaac-writing-isaac isaac-turn');
  const steps=el('details','isaac-steps');
  steps.open=true;
  const summary=el('summary','isaac-steps-summary');
  const spinner=el('span','isaac-spinner');
  const title=el('span','isaac-steps-title','Isaac está trabalhando…');
  const total=el('span','isaac-steps-total','');
  summary.append(spinner,title,total);
  const list=el('ol','isaac-steps-list');
  steps.append(summary,list);
  const answer=el('div','isaac-answer');
  const actions=el('div','isaac-actions');
  actions.hidden=true;
  root.append(steps,answer,actions);
  conversation.appendChild(root);
  scrollDown();

  const started=performance.now();
  let current=null,count=0,ticker=setInterval(()=>{total.textContent=seconds(performance.now()-started)},200);

  function closeCurrent(){
   if(!current)return;
   current.item.classList.remove('active');
   current.item.classList.add('done');
   current.time.textContent=seconds(performance.now()-current.at);
   current=null;
  }
  function renderDetail(item,detail){
   if(!detail)return;
   if(Array.isArray(detail.queries)&&detail.queries.length){
    const box=el('div','isaac-step-detail');
    for(const q of detail.queries.slice(0,8))box.appendChild(el('span','isaac-step-chip',String(q)));
    item.appendChild(box);
   }
   if(Array.isArray(detail.sources)&&detail.sources.length){
    const box=el('div','isaac-step-detail isaac-step-sources');
    for(const s of detail.sources.slice(0,10)){
     const url=String(s.url||'');
     if(!/^https?:\/\//i.test(url))continue;
     const a=el('a','isaac-step-source');
     a.href=url;a.target='_blank';a.rel='noopener noreferrer nofollow';
     a.appendChild(el('span','isaac-step-host',hostOf(url)));
     a.appendChild(el('span','isaac-step-name',String(s.title||url).slice(0,90)));
     box.appendChild(a);
    }
    if(box.childElementCount)item.appendChild(box);
   }
  }
  return {
   root,
   step(status){
    closeCurrent();
    count++;
    const item=el('li','isaac-step active');
    const line=el('div','isaac-step-line');
    line.appendChild(el('span','isaac-step-dot'));
    line.appendChild(el('span','isaac-step-text',String(status.message||status.state||'Trabalhando')));
    const time=el('span','isaac-step-time','');
    line.appendChild(time);
    item.appendChild(line);
    renderDetail(item,status.detail);
    list.appendChild(item);
    current={item,time,at:performance.now()};
    title.textContent=String(status.message||'Isaac está trabalhando…');
    scrollDown();
   },
   finish(text,failed){
    clearInterval(ticker);
    closeCurrent();
    const elapsed=performance.now()-started;
    spinner.remove();
    steps.classList.add(failed?'failed':'finished');
    title.textContent=failed?'Não consegui concluir':(count?count+(count===1?' etapa':' etapas'):'Pronto');
    total.textContent=seconds(elapsed);
    if(count)steps.open=false;else steps.remove();
    answer.innerHTML=Isaac.renderMarkdown(text)||'';
    if(failed)answer.classList.add('isaac-answer-error');
    if(!failed&&text){
     const copy=el('button','isaac-action','Copiar');
     copy.type='button';
     copy.addEventListener('click',()=>copyText(text,copy));
     actions.append(copy,el('span','isaac-time',clock()));
     actions.hidden=false;
    }
    scrollDown();
   }
  };
 }

 function copyText(text,button){
  const done=()=>{button.textContent='Copiado ✓';setTimeout(()=>{button.textContent='Copiar'},1600)};
  if(navigator.clipboard&&navigator.clipboard.writeText){
   navigator.clipboard.writeText(text).then(done,()=>fallbackCopy(text,done));
  }else fallbackCopy(text,done);
 }
 function fallbackCopy(text,done){
  const area=document.createElement('textarea');
  area.value=text;area.style.cssText='position:fixed;opacity:0;pointer-events:none';
  document.body.appendChild(area);area.select();
  try{document.execCommand('copy');done()}catch(_){}
  area.remove();
 }

 function setOpen(open){
  window.isaacWritingModeActive=!!open;
  if(open){
   if(window.isaacStopVoice)window.isaacStopVoice();
   panel.classList.add('open');
   panel.setAttribute('aria-hidden','false');
   if(!conversation.childElementCount){addStatus('MODO ESCRITA ATIVO • VOZ BLOQUEADA');addWelcome()}
   setTimeout(()=>{try{composer.focus({preventScroll:true})}catch(_){try{composer.focus()}catch(__){}}},60);
   if(window.isaacMonitorAdd)window.isaacMonitorAdd('MODO ESCRITA','Conversa por escrita aberta. Voz bloqueada.');
  }else{
   panel.classList.remove('open');
   panel.setAttribute('aria-hidden','true');
   composer.blur();
   if(window.isaacMonitorAdd)window.isaacMonitorAdd('MODO ESCRITA','Conversa por escrita fechada. Voz liberada.');
   window.isaacWritingModeActive=false;
  }
 }
 async function send(){
  const question=String(composer.value||'').trim();
  if(!question||busy)return;
  busy=true;sendButton.disabled=true;composer.value='';
  const welcome=conversation.querySelector('.isaac-welcome');
  if(welcome)welcome.remove();
  addUserMessage(question);
  const turn=createTurn();
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('PERGUNTA ESCRITA',question);
  let timeout=null;
  try{
   const controller=new AbortController();
   timeout=setTimeout(()=>controller.abort(),180000);
   const data=await window.requestIsaacJson(question,controller.signal,sessionId,status=>turn.step(status));
   clearTimeout(timeout);
   if(!data)throw Error('O servidor não retornou uma resposta válida.');
   turn.finish(data.answer||'Não consegui gerar uma resposta.',false);
   if(window.isaacMonitorAdd){
        window.isaacMonitorAdd('RESPOSTA ESCRITA',data.answer||'');
        if(data.queries?.length)window.isaacMonitorAdd('PESQUISA','Consultas: '+data.queries.join(' | '));
        if(data.sources?.length)window.isaacMonitorAdd('FONTES','Fontes encontradas:',data.sources);
       }
  }catch(err){
   clearTimeout(timeout);
   const reason=err&&err.name==='AbortError'?'a resposta demorou demais':(err?.message||'erro desconhecido');
   turn.finish('Não consegui concluir a resposta: '+reason+'.',true);
   if(window.isaacMonitorAdd)window.isaacMonitorAdd('ERRO ESCRITA',err?.message||'Falha ao processar a mensagem.');
  }finally{
   busy=false;sendButton.disabled=false;
   if(window.isaacWritingModeActive)setTimeout(()=>{try{composer.focus({preventScroll:true})}catch(_){try{composer.focus()}catch(__){}}},30);
  }
 }
 openButton.addEventListener('click',()=>setOpen(true));
 openButton.addEventListener('touchstart',e=>{e.stopPropagation();setOpen(true)},{passive:true});
 closeButton.addEventListener('click',()=>setOpen(false));
 sendButton.addEventListener('click',send);
 composer.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}});
 window.isaacWritingModeActive=false;
            // O módulo isaacCameraModule abaixo é o único dono do botão da câmera.
})();
