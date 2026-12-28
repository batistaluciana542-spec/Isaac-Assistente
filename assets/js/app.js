/* Interface do chat do Isaac: conversas salvas, etapas ao vivo, configurações e ponte com a conversa por voz. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const esc=Isaac.esc;
 const KEYS={get CHATS(){return 'isaac_chats_v1'+(Isaac.userSuffix||'')},SETTINGS:'isaac_settings_v1'};
 const LIMITS={chats:40,messages:120,text:8000};
 const REQUEST_TIMEOUT_MS=180000;

 let chats=[];
 let activeChatId=null;
 let pendingChatId=null; // id já usado no servidor por uma conversa que ainda não tem mensagens salvas
 let isGenerating=false;
 let currentController=null;
 let settings={assistantName:'Isaac',apiKey:'',mode:'rapido',theme:'dark',fontSize:'m'};

 /* ---------- Utilidades ---------- */
 function newId(){return 'chat_'+Date.now().toString(36)+Math.random().toString(36).slice(2,8)}
 function icons(root){if(window.lucide)lucide.createIcons(root)}
 function seconds(ms){return (ms/1000).toFixed(ms<10000?1:0).replace('.',',')+' s'}
 function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
 function reducedMotion(){return window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches}
 function log(type,message,extra){if(window.isaacMonitorAdd){try{window.isaacMonitorAdd(type,message,extra)}catch(_){}}}

 let toastTimer=null;
 function toast(message){
  const t=$('toast');if(!t)return;
  $('toast-msg').textContent=message;
  t.classList.remove('opacity-0','pointer-events-none');t.classList.add('opacity-100');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{t.classList.add('opacity-0','pointer-events-none');t.classList.remove('opacity-100')},2200);
 }

 /* ---------- Guardar e carregar ---------- */
 function sanitizeChats(list){
  if(!Array.isArray(list))return [];
  return list.filter(c=>c&&typeof c.id==='string'&&Array.isArray(c.messages)).map(c=>({
   id:c.id,title:String(c.title||'Conversa').slice(0,60),updatedAt:Number(c.updatedAt)||0,
   messages:c.messages.filter(m=>m&&(m.role==='user'||m.role==='model')&&typeof m.text==='string').map(m=>({
    role:m.role,text:m.text.slice(0,LIMITS.text),at:Number(m.at)||0,
    sources:Isaac.cleanSources(m.sources),steps:m.steps&&Number(m.steps.count)?{count:Number(m.steps.count),ms:Number(m.steps.ms)||0}:undefined
   }))
  }));
 }
 function load(){
  try{
   const s=JSON.parse(localStorage.getItem(KEYS.SETTINGS)||'{}')||{};
   settings={assistantName:String(s.assistantName||'Isaac').slice(0,24),apiKey:String(s.apiKey||''),mode:s.mode==='pro'?'pro':'rapido',theme:['light','auto'].includes(s.theme)?s.theme:'dark',fontSize:['p','g','xg'].includes(s.fontSize)?s.fontSize:'m'};
  }catch(_){}
  try{chats=sanitizeChats(JSON.parse(localStorage.getItem(KEYS.CHATS)||'[]'))}catch(_){chats=[]}
 }
 function save(){
  chats.sort((a,b)=>b.updatedAt-a.updatedAt);
  chats=chats.slice(0,LIMITS.chats);
  for(const c of chats)if(c.messages.length>LIMITS.messages)c.messages=c.messages.slice(-LIMITS.messages);
  for(let attempt=0;attempt<6;attempt++){
   try{
    localStorage.setItem(KEYS.CHATS,JSON.stringify(chats));
    localStorage.setItem(KEYS.SETTINGS,JSON.stringify(settings));
    return;
   }catch(_){
    if(chats.length<=1)return;
    chats=chats.slice(0,Math.max(1,Math.floor(chats.length*0.7))); // sem espaço: descarta as conversas mais antigas
   }
  }
 }

 /* ---------- Conversas ---------- */
 function activeChat(){return chats.find(c=>c.id===activeChatId)||null}
 function ensureChat(firstText){
  let chat=activeChat();
  if(chat)return chat;
  const id=pendingChatId||newId();
  pendingChatId=null;
  const title=String(firstText||'Nova conversa').replace(/\s+/g,' ').trim();
  chat={id,title:title.length>32?title.slice(0,32)+'…':title,messages:[],updatedAt:Date.now()};
  chats.unshift(chat);
  activeChatId=id;
  return chat;
 }
 function sessionId(){return activeChatId||(pendingChatId=pendingChatId||newId())}

 function abortCurrent(){if(currentController){try{currentController.abort()}catch(_){}}}
 function newChat(){
  abortCurrent();
  activeChatId=null;pendingChatId=null;
  renderChatList();renderActiveChat();
  if(window.innerWidth<768)toggleSidebar(false);
  $('user-input').focus();
 }
 function switchChat(id){
  if(id===activeChatId){if(window.innerWidth<768)toggleSidebar(false);return}
  abortCurrent();
  activeChatId=id;pendingChatId=null;
  renderChatList();renderActiveChat();
  if(window.innerWidth<768)toggleSidebar(false);
 }
 function deleteChat(id){
  if(id===activeChatId)abortCurrent();
  chats=chats.filter(c=>c.id!==id);
  if(activeChatId===id){activeChatId=null;pendingChatId=null}
  save();renderChatList();renderActiveChat();
  toast('Conversa excluída');
 }
 function clearAll(){
  abortCurrent();
  chats=[];activeChatId=null;pendingChatId=null;
  save();renderChatList();renderActiveChat();closeSettings();
  toast('Histórico limpo');
 }

 function exportActiveChat(){
  const c=activeChat();
  if(!c||!c.messages.length){toast('Nada para exportar nesta conversa');return}
  const name='Isaac';
  const txt=c.title+'\n'+'='.repeat(Math.min(40,String(c.title).length))+'\n\n'+c.messages.map(m=>(m.role==='user'?'Você':name)+':\n'+String(m.text||'')).join('\n\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([txt],{type:'text/plain;charset=utf-8'}));
  a.download=(String(c.title).replace(/[^\p{L}\p{N} ._-]/gu,'').trim().slice(0,40)||'conversa')+'.txt';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  toast('Conversa exportada');
 }
 function renderChatList(){
  const list=$('chat-list');
  list.textContent='';
  if(!chats.length){list.appendChild(el('div','px-3 py-4 text-xs text-[#c4c7c5]/50 text-center sidebar-label','Nenhuma conversa salva'));return}
  const term=(($('chat-search')||{}).value||'').trim().toLowerCase();
  const shown=term?chats.filter(c=>String(c.title||'').toLowerCase().includes(term)||c.messages.some(m=>String(m.text||'').toLowerCase().includes(term))):chats;
  if(!shown.length){list.appendChild(el('div','px-3 py-4 text-xs text-[#c4c7c5]/50 text-center sidebar-label','Nada encontrado'));return}
  for(const chat of shown){
   const active=chat.id===activeChatId;
   const row=el('div','group flex items-center justify-between gap-2 px-3 py-2.5 rounded-full cursor-pointer transition-colors '+(active?'bg-[#004a77]/50 text-[#c2e7ff]':'hover:bg-[#282a2c] text-[#e3e3e3]'));
   row.dataset.action='switch-chat';row.dataset.id=chat.id;row.tabIndex=0;row.setAttribute('role','button');
   const left=el('div','flex items-center gap-2.5 min-w-0');
   left.innerHTML='<i data-lucide="message-square" class="w-4 h-4 shrink-0 '+(active?'text-[#c2e7ff]':'text-[#c4c7c5]')+'"></i>';
   left.appendChild(el('span','text-sm truncate sidebar-label',chat.title));
   const del=el('button','md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 p-1 rounded-full hover:bg-black/30 text-[#c4c7c5] hover:text-red-400 transition-all shrink-0 sidebar-label');
   del.type='button';del.dataset.action='delete-chat';del.dataset.id=chat.id;del.title='Excluir conversa';del.setAttribute('aria-label','Excluir conversa');
   del.innerHTML='<i data-lucide="trash-2" class="w-3.5 h-3.5"></i>';
   row.appendChild(left);row.appendChild(del);list.appendChild(row);
  }
  icons(list);
 }

 /* ---------- Mensagens ---------- */
 function showMessagesArea(show){
  const welcome=$('welcome-screen'),list=$('messages-list');
  welcome.classList.toggle('hidden',show);welcome.classList.toggle('flex',!show);
  list.classList.toggle('hidden',!show);list.classList.toggle('flex',show);
 }
 function nearBottom(){const c=$('chat-container');return c.scrollHeight-c.scrollTop-c.clientHeight<140}
 function scrollToBottom(force){
  const c=$('chat-container');
  if(force||nearBottom())c.scrollTo({top:c.scrollHeight,behavior:'instant'});
 }
 function userBubble(text){
  const w=el('div','flex justify-end w-full');
  w.innerHTML='<div class="max-w-[78%] sm:max-w-[60%] flex flex-col items-end gap-0.5"><span class="text-[10px] text-[#9aa0a6] px-1.5">Você</span><div class="user-text bg-[#25272a] border border-[#4a4d52] text-[#f0f1f2] px-3 py-2 rounded-xl rounded-tr-sm text-[14px] leading-5 whitespace-pre-wrap break-words shadow-sm"></div></div>';
  w.querySelector('.user-text').textContent=text;
  w.dataset.role='user';
  const eb=el('button','js-edit p-1 rounded-full text-[#9aa0a6] hover:text-white hover:bg-[#282a2c] self-end');
  eb.type='button';eb.title='Editar pergunta';eb.setAttribute('aria-label','Editar pergunta');
  eb.innerHTML='<i data-lucide="pencil" class="w-3.5 h-3.5"></i>';
  eb.addEventListener('click',()=>{if(isGenerating)return;const t=popLastExchange();if(t===null)return;const i=$('user-input');i.value=t;autoResize();updateSendButton();i.focus()});
  w.firstChild.appendChild(eb);
  return w;
 }
 const SPARK='<svg class="w-7 h-7 shrink-0" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M14 2C14 8.627 19.373 14 26 14C19.373 14 14 19.373 14 26C14 19.373 8.627 14 2 14C8.627 14 14 8.627 14 2Z" fill="url(#isaac-spark-grad)"/></svg>';
 function modelBlock(){
  const wrap=el('div','flex items-start gap-2 sm:gap-3 w-full group');
  wrap.innerHTML='<div class="spark mt-0.5 shrink-0 scale-90">'+SPARK+'</div><div class="min-w-0 max-w-[92%] w-full"><div class="text-[10px] text-[#9aa0a6] mb-0.5 who"></div><div class="slot-steps"></div><div class="markdown-body"></div><div class="slot-sources"></div><div class="slot-actions"></div></div>';
  wrap.querySelector('.who').textContent=settings.assistantName;
  wrap.dataset.role='model';
  return wrap;
 }
 function sourcesRow(sources){
  const clean=Isaac.cleanSources(sources);
  if(!clean.length)return null;
  const row=el('div','sources-row');
  row.appendChild(el('span','sources-label','Fontes'));
  for(const s of clean){
   const a=el('a','source-pill');
   a.href=s.url;a.target='_blank';a.rel='noopener noreferrer nofollow';a.title=s.title;
   a.textContent=Isaac.hostOf(s.url)||s.title;
   row.appendChild(a);
  }
  return row;
 }
 function actionsBar(text){
  const bar=el('div','flex items-center gap-1 mt-2 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-within:opacity-100 transition-opacity');
  const b=el('button','p-1.5 rounded-full hover:bg-[#282a2c] text-[#c4c7c5] hover:text-white transition-colors');
  b.type='button';b.title='Copiar resposta';b.setAttribute('aria-label','Copiar resposta');
  b.innerHTML='<i data-lucide="copy" class="w-4 h-4"></i>';
  b.addEventListener('click',()=>Isaac.copyText(text).then(ok=>toast(ok?'Resposta copiada!':'Não consegui copiar')));
  bar.appendChild(b);
  const rg=el('button','js-regen p-1.5 rounded-full hover:bg-[#282a2c] text-[#c4c7c5] hover:text-white transition-colors');
  rg.type='button';rg.title='Gerar de novo';rg.setAttribute('aria-label','Gerar a resposta de novo');
  rg.innerHTML='<i data-lucide="refresh-cw" class="w-4 h-4"></i>';
  rg.addEventListener('click',()=>{if(isGenerating)return;const t=popLastExchange();if(t!==null)send(t)});
  bar.appendChild(rg);
  return bar;
 }
 function stepsSummaryText(steps){
  if(!steps||!steps.count)return '';
  return steps.count+(steps.count===1?' etapa':' etapas')+' • '+seconds(steps.ms||0);
 }
 function renderStoredModel(msg){
  const wrap=modelBlock();
  wrap.querySelector('.markdown-body').innerHTML=Isaac.renderMarkdown(msg.text);
  if(msg.steps){
   // Só o resumo da pesquisa feita (os detalhes de cada etapa não são guardados).
   wrap.querySelector('.slot-steps').appendChild(el('div','text-[11px] text-[#7d8186] mb-2',stepsSummaryText(msg.steps)));
  }
  const src=sourcesRow(msg.sources);if(src)wrap.querySelector('.slot-sources').appendChild(src);
  wrap.querySelector('.slot-actions').appendChild(actionsBar(msg.text));
  return wrap;
 }
 function popLastExchange(){
  const chat=activeChat();if(!chat)return null;
  let idx=-1;for(let i=chat.messages.length-1;i>=0;i--)if(chat.messages[i].role==='user'){idx=i;break}
  if(idx<0)return null;
  const text=chat.messages[idx].text;
  chat.messages.splice(idx);chat.updatedAt=Date.now();save();renderActiveChat();renderChatList();
  return text;
 }
 function markLast(){
  const list=$('messages-list');if(!list)return;
  list.querySelectorAll('.is-last').forEach(n=>n.classList.remove('is-last'));
  for(const role of ['user','model']){const all=list.querySelectorAll('[data-role="'+role+'"]');if(all.length)all[all.length-1].classList.add('is-last')}
 }
 function renderActiveChat(){
  const list=$('messages-list');
  const chat=activeChat();
  list.textContent='';
  if(!chat||!chat.messages.length){showMessagesArea(false);return}
  showMessagesArea(true);
  const frag=document.createDocumentFragment();
  for(const m of chat.messages)frag.appendChild(m.role==='user'?userBubble(m.text):renderStoredModel(m));
  list.appendChild(frag);
  icons(list);markLast();
  scrollToBottom(true);
 }

 /* ---------- Cartão de etapas (o que o Isaac está fazendo de verdade) ---------- */
 function stepsCard(){
  const d=document.createElement('details');
  d.className='steps';d.open=true;
  d.innerHTML='<summary><span class="steps-spin"></span><span class="steps-title">Começando…</span><span class="steps-total"></span></summary><ol class="steps-list"></ol>';
  const list=d.querySelector('.steps-list'),title=d.querySelector('.steps-title'),total=d.querySelector('.steps-total');
  const started=performance.now();
  let current=null,count=0;
  const ticker=setInterval(()=>{total.textContent=seconds(performance.now()-started)},200);
  function closeCurrent(){
   if(!current)return;
   current.item.classList.remove('active');current.item.classList.add('done');
   current.time.textContent=seconds(performance.now()-current.at);
   current=null;
  }
  function detail(item,info){
   if(!info)return;
   const chips=(arr)=>{
    const box=el('div','step-detail');
    for(const q of arr.slice(0,8))box.appendChild(el('span','step-chip',String(q)));
    item.appendChild(box);
   };
   if(Array.isArray(info.terms)&&info.terms.length)chips(info.terms);
   if(Array.isArray(info.queries)&&info.queries.length)chips(info.queries);
   if(Array.isArray(info.sources)&&info.sources.length){
    const box=el('div','step-detail sources');
    for(const s of info.sources.slice(0,10)){
     const url=String(s.url||'');
     if(!/^https?:\/\//i.test(url))continue;
     const a=el('a','step-source');
     a.href=url;a.target='_blank';a.rel='noopener noreferrer nofollow';
     a.appendChild(el('b','',String(s.title||url).slice(0,90)));
     a.appendChild(el('span','',Isaac.hostOf(url)));
     box.appendChild(a);
    }
    if(box.childElementCount)item.appendChild(box);
   }
  }
  return {
   el:d,
   step(status){
    closeCurrent();
    count++;
    const text=String(status.message||Isaac.activityLabel(status)||'Trabalhando');
    const item=el('li','step active');
    const line=el('div','step-line');
    line.appendChild(el('span','step-dot'));
    line.appendChild(el('span','step-text',text));
    const time=el('span','step-time','');
    line.appendChild(time);
    item.appendChild(line);
    detail(item,status.detail);
    list.appendChild(item);
    current={item,time,at:performance.now()};
    title.textContent=text;
   },
   finish(failed){
    closeCurrent();clearInterval(ticker);
    const ms=performance.now()-started;
    d.classList.add(failed?'failed':'finished');
    title.textContent=count?(count+(count===1?' etapa':' etapas')+(failed?' • interrompido':'')):(failed?'Interrompido':'Pronto');
    total.textContent=seconds(ms);
    d.open=false;
    return {count,ms};
   },
   get count(){return count}
  };
 }

 /* Mostra o texto aos poucos (como o Gemini); com "reduzir movimento" aparece de uma vez. */
 function typeOut(target,text){
  return new Promise(resolve=>{
   if(reducedMotion()||text.length<24){target.innerHTML=Isaac.renderMarkdown(text);resolve();return}
   const duration=Math.min(1800,Math.max(400,text.length*11));
   const t0=performance.now();
   (function frame(now){
    const p=Math.min(1,(now-t0)/duration);
    const n=Math.max(1,Math.floor(text.length*p));
    target.innerHTML=Isaac.renderMarkdown(p>=1?text:text.slice(0,n)+' ▋');
    scrollToBottom(false);
    if(p>=1)resolve();else requestAnimationFrame(frame);
   })(t0);
  });
 }

 /* ---------- Envio ---------- */
 function friendlyError(err){
  const m=String(err&&err.message||'');
  if(/failed to fetch|networkerror|load failed/i.test(m))return 'Não consegui falar com o servidor do Isaac. Confira sua internet e tente de novo.';
  return m||'Algo deu errado. Tente de novo em instantes.';
 }
 async function send(textOverride,opts){
  const input=$('user-input');
  const viaVoice=!!(opts&&opts.voice);
  const text=String(textOverride!==undefined?textOverride:input.value).trim();
  if(!text||isGenerating)return null;
  isGenerating=true;
  // Por voz, o que a pessoa já digitou no campo fica como está.
  if(!viaVoice){input.value='';autoResize()}
  let spoken=null;
  const chat=ensureChat(text);
  chat.messages.push({role:'user',text,at:Date.now()});
  chat.updatedAt=Date.now();
  save();renderChatList();
  showMessagesArea(true);
  const list=$('messages-list');
  list.appendChild(userBubble(text));

  const block=modelBlock();
  const card=stepsCard();
  block.querySelector('.spark').classList.add('sparkle-thinking');
  block.querySelector('.slot-steps').appendChild(card.el);
  list.appendChild(block);
  updateSendButton();scrollToBottom(true);

  const controller=currentController=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),REQUEST_TIMEOUT_MS);
  const body=block.querySelector('.markdown-body');
  log('PERGUNTA',text);
  try{
   const data=await Isaac.request(text,{signal:controller.signal,sessionId:chat.id,deep:settings.mode==='pro',onStatus:s=>{card.step(s);scrollToBottom(false);if(viaVoice)voiceState('thinking',String(s&&(s.message||Isaac.activityLabel(s))||''))}});
   const answer=String(data&&data.answer||'').trim()||'Não consegui gerar uma resposta.';
   const sources=Isaac.cleanSources(data&&data.sources);
   const summary=card.finish(false);
   block.querySelector('.spark').classList.remove('sparkle-thinking');
   log('RESPOSTA',answer);
   if(data&&data.queries&&data.queries.length)log('PESQUISA','Consultas: '+data.queries.join(' | '));
   if(sources.length)log('FONTES','Fontes encontradas:',data.sources);
   chat.messages.push({role:'model',text:answer,at:Date.now(),sources,steps:summary.count?summary:undefined});
   chat.updatedAt=Date.now();
   save();
   spoken=answer;
   await typeOut(body,answer);
   const src=sourcesRow(sources);if(src)block.querySelector('.slot-sources').appendChild(src);
   block.querySelector('.slot-actions').appendChild(actionsBar(answer));
   icons(block);
  }catch(err){
   card.finish(true);
   block.querySelector('.spark').classList.remove('sparkle-thinking');
   const aborted=err&&err.name==='AbortError';
   const msg=aborted?'Resposta interrompida.':friendlyError(err);
   body.innerHTML='<p class="answer-error"></p>';
   body.firstChild.textContent=msg;
   log('ERRO',aborted?'Resposta interrompida.':(err&&err.message)||msg);
  }finally{
   clearTimeout(timeout);
   if(currentController===controller)currentController=null;
   isGenerating=false;
   updateSendButton();markLast();scrollToBottom(false);
  }
  return spoken;
 }

 /* ---------- Campo de texto ---------- */
 function autoResize(){const i=$('user-input');i.style.height='auto';i.style.height=Math.min(i.scrollHeight,176)+'px'}
 function updateSendButton(){
  const input=$('user-input'),btn=$('send-btn'),clear=$('clear-input-btn');
  const hasText=input.value.trim().length>0;
  if(isGenerating){
   // Durante a resposta o botão vira "parar".
   btn.disabled=false;btn.dataset.action='stop';btn.setAttribute('aria-label','Parar resposta');
   btn.className='p-2.5 rounded-full bg-[#3c4043] hover:bg-[#4a4d52] text-white transition-all shrink-0';
   btn.innerHTML='<i data-lucide="square" class="w-5 h-5"></i>';icons(btn);
  }else{
   btn.dataset.action='send';btn.setAttribute('aria-label','Enviar mensagem');
   btn.disabled=!hasText;
   btn.className=hasText
    ?'p-2.5 rounded-full bg-gradient-to-tr from-blue-500 to-purple-500 hover:from-blue-400 hover:to-purple-400 text-white transition-all shrink-0 shadow-md'
    :'p-2.5 rounded-full bg-[#282a2c] text-[#c4c7c5]/40 transition-all shrink-0 disabled:cursor-not-allowed';
   btn.innerHTML='<i data-lucide="send-horizontal" class="w-5 h-5"></i>';icons(btn);
  }
  clear.classList.toggle('hidden',!hasText);
 }

 /* ---------- Menu lateral, modo e configurações ---------- */
 function toggleSidebar(force){
  const sidebar=$('sidebar'),overlay=$('sidebar-overlay'),expand=$('desktop-expand-btn');
  if(window.innerWidth<768){
   const shouldOpen=force!==undefined?force:sidebar.classList.contains('-translate-x-full');
   sidebar.classList.toggle('-translate-x-full',!shouldOpen);
   overlay.classList.toggle('hidden',!shouldOpen);
  }else{
   const collapsed=sidebar.classList.contains('md:w-[0px]');
   sidebar.classList.toggle('md:w-[0px]',!collapsed);sidebar.classList.toggle('md:border-none',!collapsed);
   sidebar.classList.toggle('w-[280px]',collapsed);
   expand.classList.toggle('hidden',collapsed);
  }
 }
 function applyMode(announce){
  const pro=settings.mode==='pro';
  const badge=$('current-model-badge');
  badge.textContent=pro?'Pro':'Rápido';
  badge.className='text-[11px] font-medium px-2 py-0.5 rounded-md border '+(pro?'bg-purple-500/20 text-purple-300 border-purple-500/40':'bg-[#282a2c] text-[#c4c7c5] border-[#333537]');
  $('check-rapido').classList.toggle('hidden',pro);$('check-pro').classList.toggle('hidden',!pro);
  if(announce)toast(pro?'Modo Pro: sempre pesquisa na web':'Modo Rápido ativado');
 }
 function selectMode(mode){
  settings.mode=mode==='pro'?'pro':'rapido';
  save();applyMode(true);
  $('model-dropdown').classList.add('hidden');
 }
 function applyAppearance(){
  const root=document.documentElement;
  const light=settings.theme==='light'||(settings.theme==='auto'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches);
  root.classList.toggle('theme-light',!!light);
  const tc=document.querySelector('meta[name="theme-color"]');if(tc)tc.setAttribute('content',light?'#ffffff':'#131314');
  root.style.fontSize={p:'90%',m:'100%',g:'115%',xg:'130%'}[settings.fontSize]||'100%';
 }
 function applySettings(){
  applyAppearance();
  $('assistant-name-header').textContent=settings.assistantName;
  $('user-input').placeholder='Pergunte ao '+settings.assistantName+'...';
  document.title=settings.assistantName;
 }
 function openSettings(){
  $('setting-name').value=settings.assistantName;
  $('setting-apikey').value=settings.apiKey;
  $('setting-theme').value=settings.theme;$('setting-font').value=settings.fontSize;
  const m=$('settings-modal');m.classList.remove('hidden');m.classList.add('flex');
 }
 function closeSettings(){const m=$('settings-modal');m.classList.add('hidden');m.classList.remove('flex')}
 function saveSettings(){
  settings.assistantName=$('setting-name').value.trim().slice(0,24)||'Isaac';
  settings.apiKey=$('setting-apikey').value.trim();
  settings.theme=$('setting-theme').value;settings.fontSize=$('setting-font').value;
  save();applySettings();renderActiveChat();closeSettings();
  toast('Configurações salvas!');
 }

 /* ---------- Conexão com o servidor ---------- */
 async function checkConnection(){
  if(document.hidden)return;
  const dot=$('conn-dot'),text=$('conn-text');
  try{
   const r=await fetch('/api/health',{cache:'no-store',credentials:'same-origin'});
   const ok=r.ok;
   dot.className='w-2 h-2 rounded-full '+(ok?'bg-emerald-400':'bg-amber-400');
   text.textContent=ok?'Conectado ao Isaac':'Servidor com problema';
  }catch(_){
   dot.className='w-2 h-2 rounded-full bg-red-400';text.textContent='Sem conexão com o servidor';
  }
 }

 /* ---------- Estado do microfone (cor e ícone do botão) ---------- */
 function voiceState(state,detail){
  const btn=$('mic-btn');
  if(!btn)return;
  btn.dataset.voice=state;
  const label=state==='idle'?'Conversar por voz':(state==='listening'?'Parar de ouvir':'Parar a voz');
  btn.setAttribute('aria-label',label);btn.title=label;
  try{document.dispatchEvent(new CustomEvent('isaac-voice',{detail:{state,text:detail||''}}))}catch(_){}
 }

 /* ---------- Ponte com a conversa por voz ---------- */
 window.IsaacApp={
  // A fala vira uma pergunta normal do chat (com etapas e fontes) e devolve a resposta para ser falada.
  askByVoice(text){return send(text,{voice:true})},
  abort:abortCurrent,
  voiceState,
  toast,
  sessionId,
  // A voz grava cada fala na conversa aberta (cria uma se ainda não houver).
  voiceMessage(role,text,meta){
   const chat=ensureChat(role==='user'?text:'Conversa por voz');
   const msg={role:role==='user'?'user':'model',text:String(text).slice(0,LIMITS.text),at:Date.now()};
   if(msg.role==='model'&&meta&&meta.sources)msg.sources=Isaac.cleanSources(meta.sources);
   chat.messages.push(msg);chat.updatedAt=Date.now();
   save();
  },
  refresh(){renderChatList();renderActiveChat()}
 };

 /* ---------- Eventos ---------- */
 const actions={
  'toggle-sidebar':()=>toggleSidebar(),
  'close-sidebar':()=>toggleSidebar(false),
  'new-chat':()=>newChat(),
  'switch-chat':t=>switchChat(t.dataset.id),
  'delete-chat':t=>deleteChat(t.dataset.id),
  'toggle-model-menu':()=>$('model-dropdown').classList.toggle('hidden'),
  'select-model':t=>selectMode(t.dataset.mode),
  'suggestion':t=>send(t.dataset.prompt),
  'shortcut':t=>{if(window.innerWidth<768)toggleSidebar(false);if(t.dataset.mode==='send')send(t.dataset.prompt);else{const i=$('user-input');i.value=t.dataset.prompt||'';autoResize();updateSendButton();i.focus();try{i.setSelectionRange(i.value.length,i.value.length)}catch(_){}}},
  'fill':t=>{const i=$('user-input');i.value=t.dataset.prompt||'';autoResize();updateSendButton();i.focus();try{i.setSelectionRange(i.value.length,i.value.length)}catch(_){}},
  'export-chat':()=>exportActiveChat(),
  'send':()=>send(),
  'stop':()=>abortCurrent(),
  'clear-input':()=>{const i=$('user-input');i.value='';autoResize();updateSendButton();i.focus()},
  'open-settings':()=>{if(window.innerWidth<768)toggleSidebar(false);openSettings()},
  'close-settings':()=>closeSettings(),
  'save-settings':()=>saveSettings(),
  'clear-all':()=>{if(confirm('Apagar todas as conversas deste aparelho?'))clearAll()},
  'open-monitor':()=>{closeSettings();const b=$('isaacHiddenMonitorButton');if(b)b.click()},
  'open-voice':()=>{if(window.IsaacVoice)window.IsaacVoice.toggleInline();else toast('A conversa por voz não está disponível')},
  'close-voice':()=>{if(window.IsaacVoice)window.IsaacVoice.close()}
 };
 document.addEventListener('click',e=>{
  const copy=e.target.closest('[data-copy-code]');
  if(copy){
   const code=copy.closest('.code-block').querySelector('code');
   Isaac.copyText(code?code.textContent:'').then(ok=>{
    toast(ok?'Código copiado!':'Não consegui copiar');
    if(ok){copy.textContent='Copiado!';setTimeout(()=>{copy.textContent='Copiar código'},1800)}
   });
   return;
  }
  const target=e.target.closest('[data-action]');
  if(target){
   // O botão de excluir fica dentro da linha da conversa: não deve abrir a conversa também.
   if(target.dataset.action==='switch-chat'&&e.target.closest('[data-action="delete-chat"]'))return;
   const fn=actions[target.dataset.action];
   if(fn)fn(target);
  }
  if(!e.target.closest('#model-picker'))$('model-dropdown').classList.add('hidden');
 });
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
   if(!$('settings-modal').classList.contains('hidden'))closeSettings();
   $('model-dropdown').classList.add('hidden');
  }
  if((e.key==='Enter'||e.key===' ')&&e.target&&e.target.dataset&&e.target.dataset.action==='switch-chat'){e.preventDefault();switchChat(e.target.dataset.id)}
 });

 function init(){
  // Gradiente da estrela definido uma vez só (evita ids repetidos a cada mensagem).
  const defs=document.createElementNS('http://www.w3.org/2000/svg','svg');
  defs.setAttribute('width','0');defs.setAttribute('height','0');defs.setAttribute('aria-hidden','true');
  defs.style.cssText='position:absolute;pointer-events:none';
  defs.innerHTML='<defs><linearGradient id="isaac-spark-grad" x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse"><stop stop-color="#4285F4"/><stop offset="0.5" stop-color="#9B72CB"/><stop offset="1" stop-color="#D96570"/></linearGradient></defs>';
  document.body.prepend(defs);

  // Saudação do título conforme a hora do aparelho.
  const hi=$('wt-hi');
  if(hi){const h=new Date().getHours();hi.textContent=h>=5&&h<12?'Bom dia':h>=12&&h<18?'Boa tarde':'Boa noite'}

  load();
  applySettings();applyMode(false);
  renderChatList();renderActiveChat();
  const input=$('user-input');
  input.addEventListener('input',()=>{autoResize();updateSendButton()});
  input.addEventListener('keydown',e=>{
   // Enter envia; Shift+Enter quebra linha. No celular o Enter do teclado também envia.
   if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}
  });
  updateSendButton();
  // Sem reconhecimento de voz no navegador, o botão do microfone não faria nada: some.
  if(window.IsaacVoice&&!window.IsaacVoice.supported()){
   $('mic-btn').classList.add('hidden');
  }
  icons();
  checkConnection();
  setInterval(checkConnection,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkConnection()});
  log('SISTEMA','Isaac iniciado.');
 }
 init();
 document.addEventListener('input',e=>{if(e.target&&e.target.id==='chat-search')renderChatList()});
})();

