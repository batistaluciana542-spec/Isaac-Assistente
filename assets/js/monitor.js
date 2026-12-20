(function(){
 const KEY='isaac-monitor-log-v1';
 const panel=document.getElementById('isaacMonitorPanel'),log=document.getElementById('isaacMonitorLog'),openBtn=document.getElementById('isaacHiddenMonitorButton');
 let entries=[];
 // O histórico fica só no localStorage. Versões antigas também gravavam no sessionStorage
 // (duplicando o espaço usado), então lemos o que sobrou de lá uma vez e limpamos.
 try{
  const localRaw=localStorage.getItem(KEY)||'';
  const legacyRaw=sessionStorage.getItem(KEY)||'';
  const localEntries=localRaw?JSON.parse(localRaw):[];
  const legacyEntries=legacyRaw?JSON.parse(legacyRaw):[];
  entries=(Array.isArray(localEntries)&&localEntries.length>=legacyEntries.length)?localEntries:(Array.isArray(legacyEntries)?legacyEntries:[]);
  if(legacyRaw)sessionStorage.removeItem(KEY);
 }catch(_){entries=[]}
 let lastServerLogTime="",monitorFilter='TODOS';
 const filterLabel={TODOS:'TODOS OS REGISTROS',PERGUNTA:'PERGUNTAS',RESPOSTA:'RESPOSTAS',PESQUISA:'CONSULTAS / PESQUISAS',FONTES:'FONTES',VOZ:'VOZ / CLOUDFARE / ISAAC',ERRO:'ERROS'};
 function entryMatches(x){
  if(monitorFilter==='TODOS')return true;
  const t=String(x.type||'').toUpperCase();
  if(monitorFilter==='PERGUNTA')return t.includes('PERGUNTA');
  if(monitorFilter==='RESPOSTA')return t.includes('RESPOSTA');
  if(monitorFilter==='PESQUISA')return t.includes('PESQUISA')||t.includes('CONSULTA');
  if(monitorFilter==='FONTES')return t.includes('FONTE');
  if(monitorFilter==='VOZ')return ['VOZ','CLOUDFARE','COMPANHEIRA','TTS','MICROFONE','RECONHECIMENTO'].some(v=>t.includes(v));
  if(monitorFilter==='ERRO')return t.includes('ERRO')||t.includes('FALHA');
  return false;
 }
 function esc(s){return String(s??'').replace(/[&<>]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]))}
 function render(){
  const visible=entries.filter(entryMatches);
  const section=document.getElementById('isaacMonitorSection');
  if(section)section.textContent=(filterLabel[monitorFilter]||monitorFilter)+' · '+visible.length+' REGISTRO(S)';
  log.innerHTML=visible.length?visible.map(x=>'<div class="isaac-log"><span class="time">'+esc(x.time)+'</span><span class="tag">['+esc(x.type)+']</span><div class="body">'+esc(x.text)+'</div>'+(x.sources||[]).map(s=>'<a class="isaac-source" href="'+esc(s.url||'#')+'" target="_blank" rel="noopener">'+esc(s.title||s.url)+'</a>').join('')+'</div>').join(''):'<div style="padding:24px 4px;color:#6f818a;font-size:12px">Nenhum registro nesta categoria.</div>';
 }
 async function syncServerLogs(){
  try{
   const since=lastServerLogTime?'&since='+encodeURIComponent(lastServerLogTime):'';
   const r=await fetch('/api/monitor?limit=500&telemetryLimit=300&learningLimit=200'+since,{cache:'no-store',credentials:'same-origin'});
   if(!r.ok){ add('ERRO','Não foi possível carregar o monitor do servidor (HTTP '+r.status+').'); return; }
   const data=await r.json();
   // Mantém o timestamp real para ordenar. Converter ISO para "10:46:37" e depois
   // tentar fazer new Date("10:46:37") é inconsistente no navegador e fazia logs
   // GROQ desaparecerem do recorte final.
   const stamp=x=>new Date(x.time||x.at||x.createdAt||Date.now()).toLocaleTimeString('pt-BR');
   const sortTime=x=>{const n=new Date(x.time||x.at||x.createdAt||0).getTime();return Number.isFinite(n)&&n>0?n:Date.now();};
   const pack=(x,tag)=>({_id:String(x.id||x.notificationId||x.requestId||''),_sort:sortTime(x),time:stamp(x),type:tag||x.type||'INFO',text:String(x.message||x.event||'')+' '+Object.entries(x).filter(([k])=>!['id','time','at','createdAt','type','event','message'].includes(k)).map(([k,v])=>k+': '+(typeof v==='object'?JSON.stringify(v):v)).join(' | ')});
   const serverLogs=Array.isArray(data.logs)?data.logs:[];
   const grokLogs=serverLogs.filter(x=>String(x.type||'').toUpperCase()==='GROK');
   const serverEntries=serverLogs.map(x=>{
    const msg=String(x.message||x.event||'').toLowerCase();
    let tag;
    if(String(x.type||'').toUpperCase()==='GROK')tag='GROQ';
    else if(msg.includes('requisição recebida')||msg.includes('pergunta recebida')||msg.includes('pergunta enviada'))tag='PERGUNTA';
    else if(msg.includes('resposta concluída')||msg.includes('resposta enviada')||msg.includes('resposta recebida'))tag='RESPOSTA';
    else if(msg.includes('pesquisa')||msg.includes('consulta')||msg.includes('search'))tag='PESQUISA';
    else if(msg.includes('fonte')||msg.includes('source'))tag='FONTES';
    else if(msg.includes('erro')||msg.includes('falha'))tag='ERRO';
    const base=pack(x,tag);
    if(String(x.message||'').toLowerCase().includes('pergunta enviada ao grok'))base.text='PERGUNTA → GROQ | '+base.text;
    else if(String(x.message||'').toLowerCase().includes('resposta recebida do grok'))base.text='RESPOSTA ← GROQ | '+base.text;
    else if(String(x.message||'').toLowerCase().includes('não retornou uma resposta válida'))base.text='GROQ | '+base.text;
    return base;
   });
   const telemetry=(data.telemetry||[]).map(x=>pack(x,'AGENTE'));
   const learning=(data.learning||[]).map(x=>({time:stamp(x),type:'APRENDIZADO',text:'ID: '+String(x.id||'')+' | status: '+String(x.status||'')+' | pergunta: '+String(x.question||'')+' | erro: '+String(x.error?.message||'')}));
   const resources=[];
   if(data.system)resources.push({time:new Date().toLocaleTimeString('pt-BR'),type:'RECURSOS',text:JSON.stringify(data.system)});
   if(data.memory)resources.push({time:new Date().toLocaleTimeString('pt-BR'),type:'MEMÓRIA',text:JSON.stringify(data.memory)});
   if(data.conversation)resources.push({time:new Date().toLocaleTimeString('pt-BR'),type:'CONVERSA',text:JSON.stringify(data.conversation)});
   if(data.primoris)resources.push({time:new Date().toLocaleTimeString('pt-BR'),type:'PRIMORIS',text:JSON.stringify(data.primoris)});
   const local=entries.filter(x=>x.local).map(x=>({...x,_sort:Number(x._sort)||Date.now()}));
   const groqNotice=grokLogs.length?[
    {time:new Date().toLocaleTimeString('pt-BR'),type:'GROQ',text:'Consultas do Groq carregadas: '+grokLogs.length+' registros.'}
   ]:[];
   // Mistura logs do servidor e do navegador pela data. Antes, os logs locais
   // entravam por último e podiam expulsar todos os logs GROQ do painel.
   const merged=[...entries,...serverEntries,...telemetry,...learning,...resources,...groqNotice,...local]
    .filter(x=>x&&x.time)
    .reduce((acc,x)=>{
     const key=x._id||((x.type||'')+'|'+(x.time||'')+'|'+(x.text||''));
     if(!acc.some(y=>(y._id||((y.type||'')+'|'+(y.time||'')+'|'+(y.text||'')))===key))acc.push(x);
     return acc;
    },[])
    .sort((a,b)=>(Number(a._sort)||0)-(Number(b._sort)||0));
   if(serverLogs.length){
    const newest=serverLogs.map(x=>Date.parse(String(x?.time||''))).filter(Number.isFinite).sort((a,b)=>b-a)[0];
    if(Number.isFinite(newest))lastServerLogTime=new Date(newest).toISOString();
   }
   entries=merged.slice(-300);
   render();
  }catch(_){ }
 }
 function add(type,text,sources){
  entries.push({time:new Date().toLocaleTimeString('pt-BR'),type,text:String(text||''),sources:Array.isArray(sources)?sources.slice(0,12):[],local:true});
  if(entries.length>1000)entries=entries.slice(-1000);
  try{
   // Guarda só os 300 mais recentes e corta textos enormes, para não estourar a cota do navegador.
   localStorage.setItem(KEY,JSON.stringify(entries.slice(-300).map(x=>({...x,text:String(x.text||'').slice(0,2000)}))));
  }catch(_){ }
  render();
 }
 window.isaacMonitorAdd=add;
 // Recupera os logs do servidor uma vez ao carregar a página. O painel não precisa de botão de atualizar:
 // os registros ficam gravados no navegador e os logs persistentes do servidor são incorporados automaticamente.
 setTimeout(()=>syncServerLogs(),250);
 document.querySelectorAll('#isaacMonitorFilters button').forEach(btn=>btn.addEventListener('click',()=>{
  monitorFilter=String(btn.dataset.filter||'TODOS');
  document.querySelectorAll('#isaacMonitorFilters button').forEach(b=>b.classList.toggle('active',b===btn));
  render();
 }));
 const openMonitor=()=>{panel.classList.add('open');render();};
 const isaacVoiceButton=document.getElementById('isaacVoiceIsaacButton');
 const cloudVoiceButton=document.getElementById('isaacVoiceCloudButton');
 function updateVoiceModeButtons(){
  if(isaacVoiceButton){
   const on=window.isaacVoiceConversationMode==='isaac';
   isaacVoiceButton.textContent=on?'ISAAC 1':'ISAAC OFF';
   isaacVoiceButton.style.borderColor=on?'rgba(80,220,255,.7)':'rgba(120,140,150,.35)';
   isaacVoiceButton.style.background=on?'rgba(30,170,255,.16)':'rgba(80,90,100,.08)';
   isaacVoiceButton.style.color=on?'#dffbff':'#91a0a8';
  }
  if(cloudVoiceButton){
   const on=window.isaacVoiceConversationMode==='cloudflare';
   cloudVoiceButton.textContent=on?'CLOUDFARE 1':'CLOUDFARE OFF';
   cloudVoiceButton.style.borderColor=on?'rgba(180,120,255,.7)':'rgba(120,140,150,.35)';
   cloudVoiceButton.style.background=on?'rgba(130,70,255,.16)':'rgba(80,90,100,.08)';
   cloudVoiceButton.style.color=on?'#eee0ff':'#91a0a8';
  }
 }
 function startSelectedVoice(mode){
  voiceConversationMode=mode;
  window.isaacVoiceConversationMode=mode;
  updateVoiceModeButtons();
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('VOZ','Modo selecionado: '+(mode==='cloudflare'?'CLOUDFARE 1':'ISAAC 1'));
  if(window.isaacStopVoice)window.isaacStopVoice();
  panel.classList.remove('open');
  // Abre a tela de voz (se ainda não estiver aberta) e começa a ouvir no modo escolhido.
  setTimeout(()=>{
   if(window.IsaacVoice&&!window.IsaacVoice.isOpen())window.IsaacVoice.open({listen:true});
   else if(window.isaacStartVoice)window.isaacStartVoice();
  },80);
 }
 updateVoiceModeButtons();
 if(isaacVoiceButton)isaacVoiceButton.addEventListener('click',()=>startSelectedVoice('isaac'));
 if(cloudVoiceButton)cloudVoiceButton.addEventListener('click',()=>startSelectedVoice('cloudflare'));
 openBtn.addEventListener('click',openMonitor);
 openBtn.addEventListener('touchstart',e=>{e.stopPropagation();openMonitor()},{passive:true});
 document.getElementById('isaacMonitorClose').addEventListener('click',()=>panel.classList.remove('open'));document.getElementById('isaacMonitorBottom').addEventListener('click',()=>{panel.scrollTo({top:panel.scrollHeight,behavior:'smooth'});});document.getElementById('isaacMonitorCopy').addEventListener('click',async()=>{const latest=entries.slice(-50);const text=latest.map(x=>{const src=(x.sources||[]).map(s=>s.url||s.title||'').join(' | ');return '['+String(x.time||'')+'] ['+String(x.type||'INFO')+'] '+String(x.text||'')+(src?' | FONTES: '+src:'')}).join('\\n');try{await navigator.clipboard.writeText(text);add('SISTEMA','Os 50 logs mais recentes foram copiados para a área de transferência.');}catch(_){const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');add('SISTEMA','Todos os logs foram copiados para a área de transferência.');}catch(__){add('ERRO','Não foi possível copiar os logs.');}ta.remove();}});
 const groqToggle=document.getElementById('isaacGroqToggle');
 async function refreshGroqToggle(){
  if(!groqToggle)return;
  try{
   const r=await fetch('/api/groq/status',{cache:'no-store',credentials:'same-origin'});
   const d=await r.json();
   groqToggle.textContent=d.enabled?'GROQ: ON':'GROQ: OFF';
   groqToggle.classList.toggle('off',!d.enabled);
   groqToggle.title=d.enabled?'Desligar Groq: nenhuma pergunta será enviada ao Groq.':'Ligar Groq: ele volta a participar das consultas.';
  }catch(_){groqToggle.textContent='GROQ: ?';}
 }
 if(groqToggle){
  groqToggle.addEventListener('click',async()=>{
   groqToggle.disabled=true;
   try{
    const current=await fetch('/api/groq/status',{cache:'no-store',credentials:'same-origin'}).then(r=>r.json());
    const r=await fetch('/api/groq/toggle',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({enabled:!Boolean(current.enabled)})});
    const d=await r.json();
    if(!r.ok||!d.ok)throw Error(d.error||'Falha ao alterar o Groq.');
    groqToggle.textContent=d.enabled?'GROQ: ON':'GROQ: OFF';
    groqToggle.classList.toggle('off',!d.enabled);
    add('SISTEMA',d.enabled?'Groq ativado. O consultor externo voltou ao fluxo.':'Groq desativado. Nenhuma nova mensagem será enviada ao Groq.');
   }catch(e){add('ERRO','Não foi possível alterar o Groq: '+(e?.message||'erro desconhecido')+'.');}
   finally{groqToggle.disabled=false;}
  });
  refreshGroqToggle();
 }

document.getElementById('isaacMonitorExport').addEventListener('click',async()=>{
  const btn=document.getElementById('isaacMonitorExport');
  const old=btn.textContent; btn.disabled=true; btn.textContent='EXPORTANDO...';
  try{
    const r=await fetch('/api/export',{cache:'no-store',credentials:'same-origin'});
    if(!r.ok)throw Error('Falha ao exportar (HTTP '+r.status+').');
    const data=await r.json();
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    a.href=url;a.download='isaac-backup-'+stamp+'.json';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    add('EXPORTAÇÃO','Backup baixado: '+String(data.counts?.total||0)+' registros.');
  }catch(e){add('ERRO','Não foi possível exportar os dados: '+(e?.message||'erro desconhecido')+'.')}
  finally{btn.disabled=false;btn.textContent=old;}
});
document.getElementById('isaacMonitorClear').addEventListener('click',async()=>{try{await fetch('/api/logs/clear',{method:'POST',credentials:'same-origin'})}catch(_){} entries=[];localStorage.removeItem(KEY);render()});
 render();
 add('SISTEMA','Monitor iniciado.');
 
})();
