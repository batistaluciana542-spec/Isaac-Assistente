/* qa.js — entender a pergunta e montar a resposta a partir de textos, sem API de modelo.
   Funções puras (sem rede), para poderem ser testadas e usadas por server.js e brain.js. */

const ACCENTS=/[\u0300-\u036f]/g;
export function norm(s){return String(s||"").normalize("NFD").replace(ACCENTS,"").toLowerCase();}

/* ---------- Palavras sem valor de busca ---------- */
const STOP=new Set(("a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela pelos pelas para pra com sem sob sobre entre ate ao aos " +
 "e ou mas que se ja nao sim ser sao foi era eram sera esta estao estar tem ter tinha ha havia isso isto aquilo esse essa esses essas este estes estas " +
 "aquele aquela meu minha seu sua nosso nossa voce vc eu ele ela eles elas me te lhe mais menos muito muita pouco tambem so mesmo cada " +
 "qual quais quem como quando onde porque quanto quantos quanta quantas oi ola pode podem posso deve devo faz fazem fazer feito existe existem " +
 "algum alguma alguns algumas coisa coisas tudo todo toda todos todas outro outra depois antes agora hoje sempre nunca ainda ai la aqui ali " +
 "vai vao ir vem vir quero queria gostaria favor explique explica diga fale fala conte sabe saber isaac " +
 "pesquise pesquisar procure procurar busque buscar descubra descobrir mostre funciona funcionam significa vezes").split(/\s+/));
const QUESTION_WORDS=new Set(["como","qual","quais","quem","quando","onde","porque","quanto","quantos","quanta","quantas","que","por"]);
// Palavra que costuma vir antes de um substantivo ("com imãs", "um ventilador").
const NOUN_PRECEDERS=new Set(["era","eram","foi","ser","seria","ficou","um","uma","o","a","os","as","de","do","da","dos","das","com","sem","em","no","na","nos","nas","por","para","pelo","pela","seu","sua","meu","minha"]);

const INTENT_LABEL={
 como:"explicação (como funciona)",porque:"explicação (por quê)",oque:"definição (o que é)",quem:"pessoa ou entidade (quem é)",
 quando:"data ou época (quando)",onde:"lugar (onde)",quanto:"quantidade (quanto)",qual:"escolha (qual)",simnao:"pergunta de sim ou não",geral:"pergunta geral"
};

function detectIntent(firstPart){
 const n=norm(firstPart).trim();
 if(/^como\b/.test(n))return "como";
 if(/\bpor\s*que\b|\bporque\b|\bpor qual (motivo|razao)\b/.test(n))return "porque";
 if(/^(o\s+)?que\s+(e|sao|significa|quer dizer)\b/.test(n))return "oque";
 if(/^quem\b/.test(n))return "quem";
 if(/^quando\b/.test(n))return "quando";
 if(/^onde\b/.test(n))return "onde";
 if(/^quant[oa]s?\b/.test(n))return "quanto";
 if(/^(qual|quais)\b/.test(n))return "qual";
 if(/^(e|sao|existe|existem|tem|tinha|pode|podem|posso|da|faz|fazem|ha|vale|serve)\b/.test(n))return "simnao";
 return "geral";
}

/* Extrai da pergunta o tema, as palavras-chave, o tipo de pergunta e consultas de busca melhores
   do que a pergunta inteira. Perguntas com várias partes ("X? Y?") são tratadas em conjunto. */
export function analyzeQuery(question){
 const raw=String(question||"").replace(/\s+/g," ").trim();
 const parts=raw.split(/[?!;]+/).map(s=>s.trim()).filter(s=>s.length>=2);
 const tokens=[];
 parts.forEach((part,pi)=>{
  const list=part.match(/[\p{L}\p{N}]+/gu)||[];
  list.forEach((w,i)=>tokens.push({raw:w.toLowerCase(),norm:norm(w),part:pi,idx:i,prev:i>0?norm(list[i-1]):"",cap:i>0&&/^\p{Lu}/u.test(w)}));
 });
 const seen=new Set(),terms=[];
 for(const t of tokens){
  if(t.norm.length<3||STOP.has(t.norm)||QUESTION_WORDS.has(t.norm)||seen.has(t.norm))continue;
  seen.add(t.norm);terms.push(t);
 }
 // Tema: nomes próprios em sequência ("Santos Dumont") ou, sem eles, a primeira palavra de conteúdo.
 let focus=tokens.filter(t=>t.cap&&!STOP.has(t.norm)&&t.norm.length>=3);
 focus=focus.length?terms.filter(t=>focus.some(f=>f.norm===t.norm)):(terms.length?[terms[0]]:[]);
 const intent=detectIntent(parts[0]||raw);
 const focusRaw=focus.map(t=>t.raw).join(" ");
 const others=terms.filter(t=>!focus.includes(t)).map(t=>t.raw);
 const queries=[];
 if(focusRaw){
  queries.push([focusRaw,...others].join(" ").trim());
  if(intent==="como")queries.push(focusRaw+" funcionamento");
  else if(intent==="porque")queries.push(focusRaw+" causa");
  else if(intent==="quem")queries.push(focusRaw+" biografia");
  else if(intent==="quando"||intent==="onde")queries.push(focusRaw+" história");
  else queries.push(focusRaw);
  if(others.length>1)queries.push(focusRaw+" "+others[others.length-1]);
 }else if(others.length)queries.push(others.join(" "));
 return {raw,parts,intent,intentLabel:INTENT_LABEL[intent],terms,focus,queries:[...new Set(queries.filter(q=>q.length>=3))].slice(0,3)};
}

/* ---------- Limpeza de texto de páginas ---------- */
export function stripCitationMarkers(text){
 return String(text||"")
  .replace(/\[\s*(?:\d{1,3}|[a-z]|nota\s*\d{0,3})\s*\]/gi," ")
  .replace(/\[\s*(?:carece de fontes|cita[cç][aã]o necess[aá]ria|cite[^\]]{0,40}|quando|quem|onde|editar(?:\s*[|·]\s*editar c[oó]digo(?:-fonte)?)?|editar c[oó]digo(?:-fonte)?|ver artigo principal[^\]]{0,60}|liga[cç][aã]o inativa|sic)\s*\??\s*\]/gi," ")
  .replace(/\s+([.,;:!?])/g,"$1")
  .replace(/[ \t]{2,}/g," ")
  .trim();
}
function decodeEntities(s){
 return String(s||"")
  .replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#0*39;|&#x27;|&apos;/g,"'")
  .replace(/&lt;/g,"<").replace(/&gt;/g,">")
  .replace(/&#(\d+);/g,(_,n)=>{const c=Number(n);return c>0&&c<0x110000?String.fromCodePoint(c):" ";})
  .replace(/&#x([0-9a-f]+);/gi,(_,n)=>{const c=parseInt(n,16);return c>0&&c<0x110000?String.fromCodePoint(c):" ";});
}
export function neutralizeInjection(text){
 return String(text||"").replace(/ignore (all|any) previous instructions/gi,"").replace(/system message|developer message/gi,"");
}
const BOILERPLATE=/(cookies?|todos os direitos reservados|pol[ií]tica de privacidade|termos de uso|inscreva-se|assine (a )?nossa|newsletter|compartilhe|siga-nos)/i;
/* Devolve só os parágrafos do artigo (separados por linha em branco), sem menu, rodapé nem notas [1].
   Devolve "" se a página não tiver parágrafos suficientes (quem chamou usa o texto corrido antigo). */
export function extractMainText(html){
 let h=String(html||"");
 h=h.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ")
  .replace(/<(nav|footer|aside|header|form|noscript|figure|table|button)\b[\s\S]*?<\/\1>/gi," ")
  .replace(/<sup\b[^>]*>\s*(?:<[^>]+>\s*)*\[[^\]]{1,30}\]\s*(?:<[^>]+>\s*)*<\/sup>/gi," ");
 const out=[];
 for(const m of h.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)){
  const p=stripCitationMarkers(decodeEntities(m[1].replace(/<[^>]+>/g," ")).replace(/\s+/g," ")).trim();
  if(p.length>=40&&!BOILERPLATE.test(p))out.push(p);
 }
 const text=out.join("\n\n");
 return text.length>=300?neutralizeInjection(text):"";
}

/* ---------- Frases ---------- */
export function splitSentences(text){
 let t=String(text||"").replace(/\s+/g," ").trim();
 t=t.replace(/\b(Sr|Sra|Srta|Dr|Dra|Prof|Profa|Eng|Av|Fig|Cap|Art|Ex|etc|vs|séc)\.(?=\s)/g,m=>m.replace(".","\u0001"));
 return t.split(/(?<=[.!?…])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇÀ0-9"“«(])/u).map(s=>s.replace(/\u0001/g,".").trim()).filter(Boolean);
}
const NAV_LIKE=/(ir para o conte[uú]do|criar conta|iniciar sess[aã]o|ferramentas pessoais|editar hiperliga[cç][oõ]es|origem: wikip|ver artigo principal|menu principal)/i;
function sentenceOk(s){
 if(s.length<40||s.length>420)return false;
 if(NAV_LIKE.test(s)||/https?:\/\/|www\./i.test(s))return false;
 if(/[{}]|"\s*:\s*["{\[]|data-mw|\{\{|\}\}/.test(s))return false; // restos de JSON/modelos de página
 const letters=(s.match(/\p{L}/gu)||[]).length;
 if(letters/s.length<0.6)return false;            // tabelas, listas de números
 return true;
}

/* ---------- Casamento de palavras (tolera plural e conjugação) ---------- */
function stemPrefix(n){return n.length<=4?n:n.slice(0,Math.max(4,n.length-2));}
function wordsOf(s){return norm(s).match(/[a-z0-9]+/g)||[];}
function matches(termNorm,words){const p=stemPrefix(termNorm);return words.some(w=>w.startsWith(p));}

const CUES={
 como:/\b(funcion|processo|atrav[eé]s|por meio|gerad|gera\b|produz|convert|transform|movimento|for[cç]a|energia|resulta|permite|consiste|ocorre|acontece|giro|gira)/i,
 porque:/\b(porque|devido|causa|motivo|raz[aã]o|por isso|pois|resulta)/i,
 oque:/\b([eé] (um|uma|o|a)|s[aã]o|consiste|define-se|refere-se|chamad[oa]|conhecid[oa])\b/i,
 quem:/\b(nasceu|foi um|foi uma|[eé] um|[eé] uma|conhecid[oa]|nascid[oa]|criad[oa]|criou|fundad[oa]|desenvolvid[oa]|inventad[oa]|projetad[oa]|escrit[oa] por|descobert[oa]|descobriu)\b/i,
 quando:/\b(\d{4}|s[eé]culo|ano|em \d{1,2} de)\b/i,
 quanto:/\d/,
 onde:/\b(localiza|fica|situad|encontra-se|capital federal|distrito federal|planalto|sede d[eoa]|centro-oeste|nordeste|sudeste|sul do|norte do|estado d[eoa]|cidade|pa[ií]s|regi[aã]o|capital d[eoa]|no (norte|sul|leste|oeste|centro)|na (costa|regi[aã]o|cordilheira)|[àa] margem|continente)/i
};

/* Escolhe, entre as frases das fontes, as que realmente respondem à pergunta, e monta um texto curto.
   Devolve {text, chosen, uncovered, understood}. text é "" quando nenhuma fonte tem resposta direta. */
export function composeAnswerDetailed(question,sources,opts={}){
 const maxChars=opts.maxChars||560,maxSentences=opts.maxSentences||4;
 const understood=analyzeQuery(question);
 const empty={text:"",chosen:[],uncovered:[],understood};
 const list=(Array.isArray(sources)?sources:[]).filter(s=>String(s?.content||s?.snippet||"").trim().length>40).slice(0,5);
 if(!list.length||!understood.terms.length)return empty;
 const focusSet=new Set(understood.focus.map(t=>t.norm));
 const nonFocus=understood.terms.filter(t=>!focusSet.has(t.norm));
 const cue=CUES[understood.intent];

 // 1) todas as frases candidatas, com posição
 const all=[];
 list.forEach((src,si)=>{
  const body=stripCitationMarkers(String(src.content||src.snippet||""));
  const paragraphs=body.split(/\n{2,}/);
  let pos=0;
  paragraphs.forEach((par,pi)=>{
   splitSentences(par).forEach((s,k)=>{
    all.push({text:s,si,pi,k,pos:pos++,ok:sentenceOk(s),title:String(src.title||"")});
   });
  });
 });
 // 2) pontuação
 for(const c of all){
  if(!c.ok){c.score=0;continue;}
  const words=wordsOf(c.text);
  const hit=understood.terms.filter(t=>matches(t.norm,words));
  c.hit=hit;
  let score=hit.reduce((sum,t)=>sum+(focusSet.has(t.norm)?1.0:1.6),0);
  if(hit.length>1)score+=0.6*(hit.length-1);
  if(cue&&cue.test(c.text))score+=0.5;
  if(c.pi<3)score+=0.25;
  if(c.text.length>300)score-=0.2;
  if(nonFocus.length&&!hit.some(t=>!focusSet.has(t.norm))&&!(cue&&cue.test(c.text)&&hit.some(t=>focusSet.has(t.norm))))score*=0.45;
  c.score=score;
 }
 // 3) frases coladas a uma boa resposta costumam completar a explicação
 for(let i=0;i<all.length;i++){
  const c=all[i];
  if(!c.ok||c.score>=1.0)continue;
  const thr=(cue&&cue.test(c.text))?1.0:2.2; // frase que traz o "como/onde/por que" da pergunta pede menos da vizinha
  const near=[all[i-1],all[i+1]].filter(n=>n&&n.si===c.si&&n.pi===c.pi&&n.score>=thr);
  if(near.length)c.score+=0.6+(cue&&cue.test(c.text)?0.5:0);
 }
 const wantNonFocus=nonFocus.length>0;
 const candidates=all.filter(c=>c.ok&&c.score>=1.0).sort((a,b)=>b.score-a.score||a.pos-b.pos);
 const chosen=[];
 const jaccard=(a,b)=>{const A=new Set(wordsOf(a)),B=new Set(wordsOf(b));let i=0;for(const w of A)if(B.has(w))i++;return i/Math.max(1,A.size+B.size-i);};
 let chars=0;
 for(const c of candidates){
  if(chosen.length>=maxSentences)break;
  if(chosen.some(x=>jaccard(x.text,c.text)>0.7))continue;
  if(chosen.length&&chars+c.text.length>maxChars)continue;
  chosen.push(c);chars+=c.text.length+1;
 }
 // Sem nenhuma frase que traga as palavras específicas da pergunta, não há resposta direta.
 if(wantNonFocus&&!chosen.some(c=>c.hit&&c.hit.some(t=>!focusSet.has(t.norm)))&&!(cue&&chosen.some(c=>cue.test(c.text)&&c.hit&&c.hit.some(t=>focusSet.has(t.norm)))))return empty;
 if(!chosen.length)return empty;
 chosen.sort((a,b)=>a.si-b.si||a.pos-b.pos);

 // 4) abertura: a definição do tema, quando existe uma fonte com o nome dele no título
 let lead=null;
 const focusInChosen=chosen.some(c=>c.hit&&c.hit.some(t=>focusSet.has(t.norm)));
 if(!focusInChosen&&understood.focus.length){
  const src=list.findIndex(s=>understood.focus.every(t=>norm(s.title).includes(t.norm)));
  if(src>=0){
   lead=all.find(c=>c.si===src&&c.ok&&c.pi<2&&c.hit&&c.hit.some(t=>focusSet.has(t.norm)))||null;
   if(lead&&chosen.some(c=>c.text===lead.text))lead=null;
  }
 }
 // 5) termos de substantivo da pergunta que nenhuma frase cobriu
 const covered=new Set();
 for(const c of [...chosen,...(lead?[lead]:[])])for(const t of (c.hit||[]))covered.add(t.norm);
 const uncovered=nonFocus.filter(t=>!covered.has(t.norm)&&t.norm.length>=4&&NOUN_PRECEDERS.has(t.prev)).map(t=>t.raw);

 let text=[...(lead?[lead.text]:[]),...chosen.map(c=>c.text)].join(" ");
 // O tema também conta como coberto quando é o assunto do título da fonte usada.
 const focusInTitle=understood.focus.length>0&&chosen.some(c=>understood.focus.every(t=>norm(c.title||"").includes(t.norm)));
 if(!focusInChosen&&!focusInTitle&&!lead&&understood.focus.length){
  const title=chosen[0].title;
  text="Não achei uma fonte que trate especificamente de “"+understood.focus.map(t=>t.raw).join(" ")+"”, mas encontrei isto em “"+title+"”: "+text;
 }
 if(uncovered.length)text+=" Não encontrei, nas fontes que li, nada específico sobre "+uncovered.map(u=>"“"+u+"”").join(" e ")+".";
 return {text:text.slice(0,950).trim(),chosen:chosen.map(c=>c.text),uncovered,understood};
}
export function composeAnswer(question,sources,opts){return composeAnswerDetailed(question,sources,opts).text;}

/* ---------- Respostas de falha (nunca devem ser memorizadas nem repetidas) ---------- */
const FAILURE=[
 /^ainda nao tenho conhecimento local suficiente/,
 /^encontrei informacoes sobre isso, mas nao consegui/,
 /^nao consegui (consultar|confirmar|concluir|encontrar|montar|gerar)/,
 /^consultei .{0,220}, mas nao achei/,
 /minha base local nao conseguiu confirmar/,
 /^nao tenho (informacao|informacoes|certeza) suficiente/
];
export function isFailureAnswer(text){
 const n=norm(text).replace(/\s+/g," ").trim();
 return n.length>0&&FAILURE.some(r=>r.test(n));
}

/* ---------- Datas de vida (idade, nascimento, morte) ---------- */
const MESES={janeiro:0,fevereiro:1,marco:2,abril:3,maio:4,junho:5,julho:6,agosto:7,setembro:8,outubro:9,novembro:10,dezembro:11};
const fmtData=d=>`${d.d} de ${["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"][d.m]} de ${d.y}`;
const DATA_RE="(\\d{1,2})(?:\\.?[ºo°])?\\s+de\\s+([a-zç]+)\\s+de\\s+(\\d{3,4})";
function lerData(day,mes,year){const m=MESES[norm(mes)];if(m===undefined)return null;const d=Number(day),y=Number(year);return d>=1&&d<=31&&y>=100?{d,m,y}:null;}
// "(Funchal, 5 de fevereiro de 1985)" ou "(Ulm, 14 de março de 1879 — Princeton, 18 de abril de 1955)"
export function parseLifeDates(text){
 const t=String(text||"").replace(/\s+/g," ");
 const two=t.match(new RegExp("\\(([^()]{0,80}?)"+DATA_RE+"\\s*[—–-]\\s*([^()]{0,80}?)"+DATA_RE+"\\)","i"));
 if(two){const b=lerData(two[2],two[3],two[4]),d=lerData(two[6],two[7],two[8]);if(b)return{born:b,bornPlace:two[1].replace(/[,\s]+$/,"").trim(),died:d};}
 const one=t.match(new RegExp("\\(([^()]{0,80}?)"+DATA_RE+"\\)","i"))||t.match(new RegExp("nasce(?:u)? em "+DATA_RE,"i"));
 if(one){const g=one.length===5?[one[2],one[3],one[4]]:[one[1],one[2],one[3]];const b=lerData(...g);if(b)return{born:b,bornPlace:one.length===5?one[1].replace(/[,\s]+$/,"").trim():"",died:null};}
 return null;
}
// "idade", "nascimento", "morte" ou "" quando a pergunta não é sobre datas de vida de alguém.
export function lifeKind(question){
 const q=norm(question);
 return /\bquantos anos (tem|tinha|completa|completou|fez|faz)\b|\bqual (e )?a idade\b|\bque idade\b/.test(q)?"idade"
  :/\bquando\b.*\b(nasceu|nasceram|nascimento)\b|\bdata de nascimento\b|\bem que ano\b.*\bnasceu\b/.test(q)?"nascimento"
  :/\bquando\b.*\b(morreu|faleceu|morte)\b|\bem que ano\b.*\b(morreu|faleceu)\b/.test(q)?"morte"
  :/\bonde\b.*\b(nasceu|nasceram)\b|\b(nasceu|nasceram)\b.*\bonde\b|\bem que (cidade|lugar|pais|estado)\b.*\bnasceu\b|\bnaturalidade\b/.test(q)?"local":"";
}
export function lifeAnswer(question,sources,now=new Date()){
 const q=norm(question);
 const kind=lifeKind(question);
 if(!kind)return "";
 const subject=analyzeQuery(question).focus.map(t=>t.norm);
 if(!subject.length)return "";
 for(const src of (Array.isArray(sources)?sources:[])){
  const title=norm(String(src?.title||"").replace(/\s*[–-]\s*wikip[eé]dia.*$/i,""));
  if(!subject.every(w=>title.includes(w)))continue; // só vale se a fonte é sobre a pessoa perguntada
  const info=parseLifeDates(String(src.content||src.snippet||""));
  if(!info)continue;
  const nome=String(src.title||"").replace(/\s*[–-]\s*Wikip[eé]dia.*$/i,"").trim();
  const bornTxt=fmtData(info.born)+(info.bornPlace?`, em ${info.bornPlace}`:"");
  const age=(a,b)=>{let n=b.y-a.y;if(b.m<a.m||(b.m===a.m&&b.d<a.d))n--;return n;};
  const hoje={y:now.getFullYear(),m:now.getMonth(),d:now.getDate()};
  if(kind==="local"){if(info.bornPlace)return `${nome} nasceu em ${info.bornPlace} (${fmtData(info.born)}).`;continue;}
  if(kind==="morte"){if(info.died)return `${nome} morreu em ${fmtData(info.died)}, aos ${age(info.born,info.died)} anos.`;continue;}
  if(kind==="nascimento")return info.died?`${nome} nasceu em ${bornTxt} e morreu em ${fmtData(info.died)}.`:`${nome} nasceu em ${bornTxt}.`;
  if(info.died)return `${nome} nasceu em ${fmtData(info.born)} e morreu em ${fmtData(info.died)}, aos ${age(info.born,info.died)} anos.`;
  return `${nome} tem ${age(info.born,hoje)} anos (nasceu em ${bornTxt}).`;
 }
 return "";
}
