/* Utilidades compartilhadas pelos outros scripts da página (carregado primeiro). */
(function(){
 const Isaac=window.Isaac=window.Isaac||{};

 const ESC={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
 Isaac.esc=function(value){return String(value??'').replace(/[&<>"']/g,m=>ESC[m])};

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
    flush();const buf=[];i++;
    while(i<lines.length&&!/^\s*```\s*$/.test(lines[i])){buf.push(lines[i]);i++}
    i++;out.push('<pre><code>'+Isaac.esc(buf.join('\n'))+'</code></pre>');continue;
   }
   if(!line.trim()){flush();i++;continue}
   const h=line.match(/^\s{0,3}#{1,4}\s+(.+)$/);
   if(h){flush();out.push('<h4>'+inline(h[1])+'</h4>');i++;continue}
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
  const {question,sessionId,signal,onStatus}=opts||{};
  let response;
  try{
   response=await fetch('/api/chat/stream',{
    method:'POST',
    headers:{'Content-Type':'application/json',Accept:'text/event-stream'},
    credentials:'same-origin',
    signal,
    body:JSON.stringify({question,candidates:[question],sessionId:sessionId||'default'})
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
})();
