/* Utilidades compartilhadas pelos outros scripts da página (carregado antes deles). */
(function(){
 const Isaac=window.Isaac=window.Isaac||{};

 const ESC={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
 Isaac.esc=function(value){return String(value??'').replace(/[&<>"']/g,m=>ESC[m])};
 Isaac.hostOf=function(url){try{return new URL(url).hostname.replace(/^www\./,'')}catch(_){return ''}};

 /* Fontes devolvidas pelo servidor -> lista curta e segura ({title,url}), só links http(s), sem repetir. */
 Isaac.cleanSources=function(list,max){
  const out=[],seen=new Set();
  for(const s of Array.isArray(list)?list:[]){
   const url=String(s&&s.url||'');
   if(!/^https?:\/\//i.test(url)||seen.has(url))continue;
   seen.add(url);
   out.push({title:String(s.title||Isaac.hostOf(url)||url).replace(/\s+/g,' ').trim().slice(0,100),url:url.slice(0,500)});
   if(out.length>=(max||6))break;
  }
  return out;
 };

 /* Copia texto para a área de transferência (com plano B para navegadores sem a API). */
 Isaac.copyText=function(text){
  return new Promise(resolve=>{
   const fallback=()=>{
    const area=document.createElement('textarea');
    area.value=text;area.setAttribute('readonly','');area.style.cssText='position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(area);area.select();
    let ok=false;try{ok=document.execCommand('copy')}catch(_){}
    area.remove();resolve(ok);
   };
   if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(()=>resolve(true),fallback);
   else fallback();
  });
 };

 /* ---------- Configurações guardadas no aparelho ---------- */
 Isaac.settings=function(){
  try{return JSON.parse(localStorage.getItem('isaac_settings_v1')||'{}')||{}}catch(_){return {}}
 };
 /* Cabeçalhos das chamadas ao servidor. A chave só é enviada se a pessoa preencheu nas configurações. */
 Isaac.headers=function(extra){
  const h=Object.assign({'Content-Type':'application/json'},extra||{});
  const key=String(Isaac.settings().apiKey||'').trim();
  if(key)h['x-api-key']=key;
  return h;
 };

 /* ---------- Markdown seguro ----------
    Todo o texto é escapado ANTES de virar HTML, então nada vindo do servidor ou de páginas da web
    consegue injetar tags. Só links http(s) viram <a>. */
 function link(url,label){
  return '<a href="'+url+'" target="_blank" rel="noopener noreferrer nofollow">'+label+'</a>';
 }
 function inline(raw){
  const codes=[];
  let s=Isaac.esc(raw).replace(/`([^`\n]+)`/g,(_,c)=>{codes.push(c);return '\u0000'+(codes.length-1)+'\u0000'});
  s=s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,(_,label,url)=>link(url,label));
  s=s.replace(/(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:!?])/g,(_,pre,url)=>pre+link(url,url));
  s=s.replace(/\*\*([^\s*](?:[^*]*[^\s*])?)\*\*/g,'<strong>$1</strong>');
  s=s.replace(/(^|[^*\w])\*([^\s*](?:[^*]*[^\s*])?)\*(?!\*)/g,'$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g,(_,n)=>'<code>'+codes[Number(n)]+'</code>');
 }
 Isaac.renderMarkdown=function(source){
  const text=String(source??'').replace(/\r\n?/g,'\n').trim();
  if(!text)return '';
  const lines=text.split('\n'),out=[],para=[];
  const isBullet=l=>/^\s*[-*•]\s+/.test(l),isNumber=l=>/^\s*\d+[.)]\s+/.test(l),isQuote=l=>/^\s*>\s?/.test(l);
  const flush=()=>{if(para.length){out.push('<p>'+inline(para.join('\n')).replace(/\n/g,'<br>')+'</p>');para.length=0}};
  let i=0;
  while(i<lines.length){
   const line=lines[i];
   if(/^\s*```/.test(line)){
    flush();
    const lang=((line.match(/^\s*```\s*([\w+#.-]{1,20})/)||[])[1]||'texto').toLowerCase();
    const buf=[];i++;
    while(i<lines.length&&!/^\s*```\s*$/.test(lines[i])){buf.push(lines[i]);i++}
    i++;
    out.push('<div class="code-block"><div class="code-header"><span>'+Isaac.esc(lang)+'</span><button type="button" data-copy-code>Copiar código</button></div><pre><code>'+Isaac.esc(buf.join('\n'))+'</code></pre></div>');
    continue;
   }
   if(!line.trim()){flush();i++;continue}
   const h=line.match(/^\s{0,3}(#{1,4})\s+(.+)$/);
   if(h){flush();const tag=h[1].length<=2?'h2':'h3';out.push('<'+tag+'>'+inline(h[2])+'</'+tag+'>');i++;continue}
   if(isBullet(line)){
    flush();const items=[];
    while(i<lines.length&&isBullet(lines[i])){items.push(lines[i].replace(/^\s*[-*•]\s+/,''));i++}
    out.push('<ul>'+items.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>');continue;
   }
   if(isNumber(line)){
    flush();const items=[];
    while(i<lines.length&&isNumber(lines[i])){items.push(lines[i].replace(/^\s*\d+[.)]\s+/,''));i++}
    out.push('<ol>'+items.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ol>');continue;
   }
   if(isQuote(line)){
    flush();const items=[];
    while(i<lines.length&&isQuote(lines[i])){items.push(lines[i].replace(/^\s*>\s?/,''));i++}
    out.push('<blockquote>'+inline(items.join('\n')).replace(/\n/g,'<br>')+'</blockquote>');continue;
   }
   para.push(line);i++;
  }
  flush();
  return out.join('');
 };

 /* ---------- Etapas reais do servidor ----------
    Rótulos curtos para cada "state" que o servidor envia (ver handleChat/research em server.js). */
 const STATE_LABEL={
  recebendo:'RECEBENDO',analisando:'ANALISANDO',entendimento:'INTERPRETANDO',primoris:'VERIFICANDO CAPACIDADES',
  executando:'EXECUTANDO',memoria:'CONSULTANDO MEMÓRIA',ferramentas:'USANDO FERRAMENTAS',contexto:'LENDO O CONTEXTO',
  conhecimento:'CONSULTANDO CONHECIMENTO',calculando:'CALCULANDO',pesquisando:'PESQUISANDO',planejando:'PLANEJANDO PESQUISA',
  buscando:'BUSCANDO NA WEB',ranqueando:'ESCOLHENDO FONTES',lendo:'LENDO PÁGINAS','segunda-rodada':'AMPLIANDO A PESQUISA',
  alternativa:'BUSCA ALTERNATIVA',sintetizando:'ORGANIZANDO',raciocinando:'RACIOCINANDO',revisando:'REVISANDO',
  aprendendo:'APRENDENDO',finalizando:'FINALIZANDO'
 };
 Isaac.activityLabel=function(status){
  const key=String(status?.state||'').toLowerCase();
  return STATE_LABEL[key]||(key?key.toUpperCase():'PENSANDO');
 };

 /* ---------- Cliente do chat com etapas ao vivo ----------
    Usa /api/chat/stream (Server-Sent Events via fetch). Devolve o resultado final ("done"), ou null se o
    stream não estiver disponível — nesse caso quem chamou usa o /api/chat normal. */
 Isaac.streamChat=async function(opts){
  const {question,sessionId,signal,onStatus,deep,geo}=opts||{};
  let response;
  try{
   response=await fetch('/api/chat/stream',{
    method:'POST',
    headers:Isaac.headers({Accept:'text/event-stream'}),
    credentials:'same-origin',
    signal,
    body:JSON.stringify({question,candidates:[question],sessionId:sessionId||'default',deep:deep===true,geo:geo||undefined})
   });
  }catch(err){
   if(err&&err.name==='AbortError')throw err;
   return null;
  }
  if(!response.ok){
   if([401,403,429].includes(response.status)){
    let data=null;try{data=await response.json()}catch(_){}
    throw Error(data?.error||('Falha ao conectar com o núcleo de IA (HTTP '+response.status+').'));
   }
   return null;
  }
  if(!response.body||!response.body.getReader)return null;
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',result=null,gotEvent=false;
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   buffer+=decoder.decode(value,{stream:true});
   let end;
   while((end=buffer.indexOf('\n\n'))>=0){
    const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
    let event='message',data='';
    for(const line of block.split('\n')){
     if(line.startsWith('event:'))event=line.slice(6).trim();
     else if(line.startsWith('data:'))data+=line.slice(5).trim();
    }
    let payload=null;try{payload=JSON.parse(data)}catch(_){}
    gotEvent=true;
    if(event==='status'&&payload&&typeof onStatus==='function'){try{onStatus(payload)}catch(_){}}
    else if(event==='done')result=payload;
   }
  }
  if(!result){
   if(gotEvent)throw Error('A conexão com o Isaac foi interrompida antes da resposta final.');
   return null;
  }
  return result;
 };

 /* Pergunta ao Isaac: tenta o stream (com as etapas reais) e, se não houver, usa o chat normal. */
 /* ---------- Localização para o clima ----------
    Só pedimos a localização quando a pessoa pergunta do tempo SEM dizer a cidade ("clima", "vai chover hoje?",
    "como está o tempo aqui?"). Vai junto só dessa pergunta, arredondada (~1 km), e o servidor não guarda. */
 const plain=t=>String(t||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[?!.,;:]+/g,' ').replace(/\s+/g,' ').trim();
 Isaac.wantsLocalWeather=function(text){
  const n=plain(text);if(!n||n.length>70)return false;
  const HERE='(?: (?:aqui|por aqui|onde estou|na minha cidade|em minha cidade|perto de mim|na minha regiao))?(?: de hoje| hoje| agora| atual| amanha)?';
  return new RegExp('^(?:me (?:diz|diga|fala|mostra) )?(?:qual (?:e )?)?(?:como (?:esta|ta) )?(?:a |o )?(?:previsao do tempo|previsao|clima|tempo|temperatura)'+HERE+'$').test(n)
   ||new RegExp('^(?:vai|ira) chover(?: hoje| amanha)?'+HERE+'$').test(n)
   ||new RegExp('^(?:esta|ta|vai estar|vai fazer) (?:calor|frio|quente|friozinho)'+HERE+'$').test(n)
   ||new RegExp('^(?:quantos graus|que temperatura) (?:esta fazendo|faz|esta)'+HERE+'$').test(n);
 };
 Isaac.getGeo=function(){
  return new Promise(resolve=>{
   try{
    if(!navigator.geolocation)return resolve(null);
    navigator.geolocation.getCurrentPosition(
     p=>{resolve({lat:p.coords.latitude,lon:p.coords.longitude});try{window.dispatchEvent(new CustomEvent('isaac-geo'))}catch(_){}},
     ()=>resolve(null),
     {enableHighAccuracy:false,timeout:9000,maximumAge:10*60*1000}
    );
   }catch(_){resolve(null)}
  });
 };
 Isaac.request=async function(question,opts){
  const {signal,sessionId,onStatus,deep}=opts||{};
  // Timer e cronômetro rodam no aparelho: respondem na hora, sem servidor.
  const timerReply=window.IsaacTimer&&IsaacTimer.handle(question);
  if(timerReply)return timerReply;
  const geo=Isaac.wantsLocalWeather(question)?await Isaac.getGeo():null;
  const streamed=await Isaac.streamChat({question,signal,sessionId,onStatus,deep,geo});
  if(streamed)return streamed;
  const response=await fetch('/api/chat',{
   method:'POST',
   headers:Isaac.headers(),
   credentials:'same-origin',
   signal,
   body:JSON.stringify({question,candidates:[question],sessionId:sessionId||'default',deep:deep===true,geo:geo||undefined})
  });
  let data=null;
  try{data=await response.json()}catch(_){}
  if(!response.ok)throw Error(data?.error||('Falha ao conectar com o núcleo de IA (HTTP '+response.status+').'));
  if(!data)throw Error('O servidor não retornou uma resposta válida.');
  return data;
 };
})();
