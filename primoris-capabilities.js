import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const FILE=process.env.ISAAC_PRIMORIS_FILE||path.join(process.cwd(),"isaac-primoris-data.json");
const SUPABASE_URL=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
const SUPABASE_TABLE=String(process.env.ISAAC_SUPABASE_TABLE||"isaac_primoris_state");

function hasSupabasePersistence(){return Boolean(SUPABASE_URL&&SUPABASE_KEY);}

async function supabaseRequest(pathname,options={}){
  if(!hasSupabasePersistence())return null;
  const r=await fetch(SUPABASE_URL+"/rest/v1/"+pathname,{
    ...options,
    headers:{
      apikey:SUPABASE_KEY,
      Authorization:"Bearer "+SUPABASE_KEY,
      "Content-Type":"application/json",
      ...(options.headers||{})
    }
  });
  if(!r.ok)throw new Error("Supabase HTTP "+r.status);
  const text=await r.text();
  return text?JSON.parse(text):null;
}

const DEFAULT={
  version:1,
  profile:{name:"Anthony"},
  finances:{opening:0,transactions:[]},
  tasks:[],
  reminders:[],
  studies:[],
  opportunities:[],
  events:[],
  notes:[],
  shopping:[],
  taught:[],
  notifications:[]
};

const dbs=new Map();
const GUEST="default";
function ownerKey(o){return String(o||GUEST).replace(/[^a-zA-Z0-9_-]/g,"").slice(0,64)||GUEST;}
function ownerFile(o){return o===GUEST?FILE:FILE.replace(/\.json$/,"")+"-"+o+".json";}
let saveQueue=Promise.resolve();

function cloneDefault(){return structuredClone(DEFAULT);}

function normalizeDB(raw){
  raw=raw||{};
  return {
    ...cloneDefault(),
    ...raw,
    finances:{...DEFAULT.finances,...(raw.finances||{}),transactions:Array.isArray(raw.finances?.transactions)?raw.finances.transactions:[]},
    tasks:Array.isArray(raw.tasks)?raw.tasks:[],
    reminders:Array.isArray(raw.reminders)?raw.reminders:[],
    studies:Array.isArray(raw.studies)?raw.studies:[],
    opportunities:Array.isArray(raw.opportunities)?raw.opportunities:[],
    events:Array.isArray(raw.events)?raw.events:[],
    notes:Array.isArray(raw.notes)?raw.notes:[],
    shopping:Array.isArray(raw.shopping)?raw.shopping:[],
    taught:Array.isArray(raw.taught)?raw.taught:[],
    notifications:Array.isArray(raw.notifications)?raw.notifications:[]
  };
}

async function load(owner){
  if(hasSupabasePersistence()){
    try{
      const rows=await supabaseRequest(encodeURIComponent(SUPABASE_TABLE)+"?id=eq."+encodeURIComponent(owner)+"&select=data&limit=1");
      if(Array.isArray(rows)&&rows[0]?.data)return normalizeDB(rows[0].data);
      const fresh=cloneDefault();
      await supabaseRequest(encodeURIComponent(SUPABASE_TABLE),{
        method:"POST",
        headers:{Prefer:"resolution=merge-duplicates,return=minimal"},
        body:JSON.stringify({id:owner,data:fresh,updated_at:new Date().toISOString()})
      });
      return fresh;
    }catch{}
  }
  try{
    return normalizeDB(JSON.parse(await fs.readFile(ownerFile(owner),"utf8")));
  }catch{return cloneDefault();}
}

async function getDB(owner){
  const o=ownerKey(owner);
  if(!dbs.has(o))dbs.set(o,load(o));
  const db=await dbs.get(o);
  Object.defineProperty(db,"__owner",{value:o,enumerable:false,configurable:true,writable:true});
  return db;
}

function save(db){
  const owner=db.__owner||GUEST;
  saveQueue=saveQueue.then(async()=>{
    if(hasSupabasePersistence()){
      try{
        await supabaseRequest(encodeURIComponent(SUPABASE_TABLE),{
          method:"POST",
          headers:{Prefer:"resolution=merge-duplicates,return=minimal"},
          body:JSON.stringify({id:owner,data:db,updated_at:new Date().toISOString()})
        });
        return;
      }catch{}
    }
    const file=ownerFile(owner),tmp=file+".tmp";
    await fs.writeFile(tmp,JSON.stringify(db,null,2),"utf8");
    await fs.rename(tmp,file);
  }).catch(()=>{});
  return saveQueue;
}

function normalize(s){
  return String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
}

function money(v){
  return Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
}

function parseAmount(text){
  const m=String(text||"").match(/(?:r\$\s*)?(-?\d+(?:[.,]\d+)?)/i);
  return m?Number(m[1].replace(",",".")):null;
}

const TZ=process.env.ISAAC_TZ||"America/Fortaleza";
export function localDateISO(d=new Date()){
  return new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
}
function addDaysISO(iso,n){
  const [y,m,d]=iso.split("-").map(Number);
  return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);
}
function weekdayOf(iso){
  const [y,m,d]=iso.split("-").map(Number);
  return new Date(Date.UTC(y,m-1,d)).getUTCDay();
}
// Converte "data + hora do relógio do usuário" no instante real (o servidor roda em UTC).
export function zonedToDate(date,time){
  const [y,m,d]=String(date).slice(0,10).split("-").map(Number);
  const [hh,mm]=String(time||"08:00").slice(0,5).split(":").map(Number);
  const guess=Date.UTC(y,m-1,d,hh,mm||0);
  const parts=new Intl.DateTimeFormat("en-US",{timeZone:TZ,hourCycle:"h23",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date(guess));
  const g=k=>Number(parts.find(p=>p.type===k).value);
  const wall=Date.UTC(g("year"),g("month")-1,g("day"),g("hour"),g("minute"));
  return new Date(guess-(wall-guess));
}
const WEEKDAYS={domingo:0,segunda:1,terca:2,quarta:3,quinta:4,sexta:5,sabado:6};
export function dateText(text,now=new Date()){
  const n=normalize(text);
  const today=localDateISO(now);
  if(/\bdepois de amanha\b/.test(n))return addDaysISO(today,2);
  if(/\bamanha\b/.test(n))return addDaysISO(today,1);
  if(/\bhoje\b/.test(n))return today;
  if(/\bontem\b/.test(n))return addDaysISO(today,-1);
  const daqui=n.match(/\bdaqui a (\d{1,3}) dias?\b/);
  if(daqui)return addDaysISO(today,Number(daqui[1]));
  if(/\bsemana que vem\b|\bproxima semana\b/.test(n))return addDaysISO(today,7);
  const m=String(text||"").match(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/);
  if(m){
    let y=m[3]?Number(m[3]):Number(today.slice(0,4));
    if(y<100)y+=2000;
    return y+"-"+String(Number(m[2])).padStart(2,"0")+"-"+String(Number(m[1])).padStart(2,"0");
  }
  const wd=n.match(/\b(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/);
  if(wd){
    const target=WEEKDAYS[wd[1]];
    let diff=(target-weekdayOf(today)+7)%7;
    if(diff===0)diff=7;
    return addDaysISO(today,diff);
  }
  return null;
}
export function formatDateBR(iso){
  if(!iso)return "";
  const [y,m,d]=String(iso).slice(0,10).split("-");
  return d+"/"+m+(y&&y!==localDateISO().slice(0,4)?"/"+y:"");
}

// Só aceita horário explícito ("às 9h", "9:30", "15h", "meio-dia"), para "3 pilhas" não virar 03:00.
export function timeText(text){
  const n=normalize(text);
  if(/\bmeio[- ]dia\b/.test(n))return "12:00";
  if(/\bmeia[- ]noite\b/.test(n))return "00:00";
  let h=null,min=0;
  let m=n.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if(m){h=Number(m[1]);min=Number(m[2]);}
  if(h===null){m=n.match(/\b([01]?\d|2[0-3])\s*h(?:oras?)?(?:\s*([0-5]\d))?\b/);if(m){h=Number(m[1]);min=Number(m[2]||0);}}
  if(h===null){m=n.match(/\bas\s+([01]?\d|2[0-3])(?:\s*(?:e|:)\s*([0-5]\d))?\b(?!\s*(?:reais|real|dias|anos|minutos))/);if(m){h=Number(m[1]);min=Number(m[2]||0);}}
  if(h===null)return null;
  if(/\b(da tarde|da noite)\b/.test(n)&&h<12)h+=12;
  if(/\bda manha\b/.test(n)&&h===12)h=0;
  return String(h).padStart(2,"0")+":"+String(min).padStart(2,"0");
}

function titleAfter(text,patterns){
  for(const re of patterns){
    const m=String(text||"").match(re);
    if(m?.[1])return m[1].trim().replace(/[.!?]+$/,"");
  }
  return "";
}

function actionTitle(text,patterns){
  const raw=String(text||"").trim();
  const named=raw.match(/\b(?:chamado|chamada|com o nome de|intitulado|intitulada)\s+(.+?)(?:\s+(?:hoje|amanhã|amanha|às|as)\b.*)?$/i);
  if(named?.[1])return named[1].trim().replace(/[.!?]+$/,"");
  return titleAfter(raw,patterns);
}

function addNotification(db,title,message,type="assistant"){
  db.notifications.unshift({id:randomUUID(),title,message,type,read:false,createdAt:new Date().toISOString()});
  db.notifications=db.notifications.slice(0,50);
}

function financeBalance(f){
  return Number(f.opening||0)+f.transactions.reduce((s,x)=>s+(x.type==="entrada"?Number(x.amount||0):x.type==="gasto"||x.type==="pagamento"?-Number(x.amount||0):0),0);
}

function financeDebt(f){
  return Math.max(0,f.transactions.reduce((s,x)=>s+(x.type==="divida"?Number(x.amount||0):x.type==="pagamento"?-Number(x.amount||0):0),0));
}

function listTitle(text, words){
  const n=normalize(text);
  for(const w of words){
    const i=n.indexOf(w);
    if(i>=0)return text.slice(i+w.length).replace(/^(?:a|o|as|os|minha|meu|minhas|meus)\s+/i,"").trim();
  }
  return "";
}

function detectAction(q){
  const n=normalize(q);
  const hasAny=(...xs)=>xs.some(x=>n.includes(x));
  const actionVerb=hasAny("crie","criar","cria","adicione","adicionar","adicionei","coloque","coloca","registre","registrar","registra","salve","salvar","salva","anote","anotar","anota","marque","marcar","marca","lembre","lembrar","lembra","guarde","guardar","guarda","faz","faca","faça","preciso que","inclua","inclui");

  // ---- Lembretes, lista de compras e anotações (têm prioridade sobre finanças e tarefas) ----
  const cleanSpaces=t=>String(t||"").replace(/\s+/g," ").trim();
  // Lista de compras: adicionar
  const shopAdd=String(q).match(/\b(?:adiciona|adicione|adicionar|coloca|coloque|colocar|poe|põe|bota|inclui|inclua|incluir|anota|anote|anotar)\s+(.+?)\s+(?:na|à|a|em|nessa)\s+(?:minha\s+|nossa\s+)?(?:lista|listinha)(?:\s+de\s+compras?)?\s*[.!]?$/i)
    ||String(q).match(/^\s*(?:lista de compras?|compras?)\s*[:\-]\s*(.+)$/i)
    ||String(q).match(/\b(?:adiciona|adicione|adicionar|coloca|coloque|colocar|poe|põe|bota|inclui|inclua|incluir|anota|anote|anotar)\s+(?:na|à|em|nessa)\s+(?:minha\s+|nossa\s+)?(?:lista|listinha)(?:\s+de\s+compras?)?\s*[:\-]\s*(.+)$/i)
    ||String(q).match(/\b(?:preciso|tenho que|vou|quero|precisamos)\s+comprar\s+(.+)$/i);
  if(shopAdd&&!/\b(?:r\$|reais)\b/i.test(q)){
    const items=cleanSpaces(shopAdd[1]).replace(/[.!?]+$/,"").split(/\s*(?:,|;|\be\b)\s*/i).map(x=>cleanSpaces(x.replace(/^(?:um|uma|o|a|os|as)\s+/i,""))).filter(x=>x.length>=2);
    if(items.length)return {type:"shopping_add",items};
  }
  if(/\b(?:minha|nossa|a)\s+lista\s+de\s+compras?\b|\blista\s+de\s+compras?\b/.test(n)&&/\b(?:mostra|mostre|ver|veja|qual|quais|que tem|o que tem|o que ha|me diz|me diga|listar|lista)\b/.test(n)&&!/\b(?:tira|tire|remove|remova|limpa|limpe|esvazia|esvazie|apaga|apague)\b/.test(n))
    return {type:"shopping_list"};
  if(/^(?:minha |a )?lista de compras?[?.!]*$/.test(n))return {type:"shopping_list"};
  const shopRemove=String(q).match(/\b(?:tira|tire|remove|remova|retira|retire|risca|risque|apaga|apague|exclui|exclua)\s+(.+?)\s+(?:da|de|na)\s+(?:minha\s+)?lista(?:\s+de\s+compras?)?\s*[.!]?$/i);
  if(shopRemove)return {type:"shopping_remove",item:cleanSpaces(shopRemove[1]).replace(/^(?:o|a|os|as)\s+/i,"")};
  if(/\b(?:limpa|limpe|esvazia|esvazie|apaga|apague|zera|zere)\b.*\blista\b/.test(n))return {type:"shopping_clear"};
  const bought=String(q).match(/^\s*(?:j[aá]\s+)?comprei\s+(?:o|a|os|as)?\s*([^\d$]{2,60}?)\s*[.!]?$/i);
  if(bought&&!/\b(?:r\$|reais)\b/i.test(q))return {type:"shopping_bought",item:cleanSpaces(bought[1])};

  // Lembretes
  const remMatch=String(q).match(/\b(?:me\s+)?(?:lembr[ae]|avis[ae])\b(?!\s*(?:de que horas|que horas))\s*(.*)$/i)
    ||String(q).match(/\b(?:cri[ae]r?|adicion[ae]r?|faz|fa[cç]a)\s+(?:um\s+)?lembrete\s*(?:para|pra|de|:)?\s*(.*)$/i)
    ||String(q).match(/^\s*lembrete\s*[:\-]\s*(.*)$/i)
    ||String(q).match(/\b(?:n[aã]o\s+esquecer|n[aã]o\s+me\s+deixe?\s+esquecer)\s*(?:de)?\s*(.*)$/i);
  if(remMatch&&!/\b(?:meus|minhas)\s+lembretes\b/.test(n)){
    const when=dateText(q),time=timeText(q);
    const L="(?<![\\p{L}\\d])",R="(?![\\p{L}\\d])"; // bordas de palavra que entendem acentos
    const strip=(t,re)=>t.replace(new RegExp(re,"giu")," ");
    let title=cleanSpaces(remMatch[1]);
    for(const re of [
      L+"(?:depois de amanh[aã]|amanh[aã]|hoje|semana que vem|pr[oó]xima semana)"+R,
      L+"daqui a \\d{1,3} dias?"+R,
      L+"(?:(?:na|no|nessa|nesta|para|pra|pro|dia)\\s+)?(?:domingo|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado)(?:-feira)?"+R,
      L+"(?:[aà]s?\\s+)?\\d{1,2}\\s*(?::\\d{2}|h(?:oras?)?\\s*\\d{0,2})(?:\\s+da\\s+(?:manh[aã]|tarde|noite))?",
      L+"[aà]s\\s+\\d{1,2}(?:\\s+horas?)?(?:\\s+da\\s+(?:manh[aã]|tarde|noite))?"+R,
      L+"(?:[aà]o\\s+)?meio[- ]dia"+R,L+"(?:[aà]\\s+)?meia[- ]noite"+R,
      L+"(?:dia\\s+)?\\d{1,2}[\\/-]\\d{1,2}(?:[\\/-]\\d{2,4})?"+R
    ])title=strip(title,re);
    title=cleanSpaces(title).replace(/^(?:de|que|para|pra|a|o)\s+/i,"").replace(/[\s,.;:!?-]+$/,"");
    return {type:"reminder",title,date:when,time};
  }

  const remDel=String(q).match(/\b(?:apaga|apague|remove|remova|exclui|exclua|cancela|cancele|deleta|delete)\s+(?:o\s+)?lembrete\s*(?:de|para|pra|sobre)?\s*(.+)$/i);
  if(remDel)return {type:"delete_reminder",title:cleanSpaces(remDel[1])};
  // Anotações: apagar e adicionar
  const noteDel=String(q).match(/\b(?:apaga|apague|remove|remova|exclui|exclua|deleta|delete)\s+(?:a\s+)?(?:anota[cç][aã]o|nota)\s+(?:n[uú]mero\s+|n[ºo°]\s*)?(\d+)\b/i);
  if(noteDel)return {type:"note_delete",index:Number(noteDel[1])};
  const noteAdd=String(q).match(/^\s*(?:anota|anote|anotar|guarda|guarde|guardar|salva|salve|salvar)(?:\s+(?:isso|ai|aí|uma nota|uma anota[cç][aã]o|a nota|essa nota))?\s*[:,\-]\s*(.+)$/i)
    ||String(q).match(/^\s*(?:anota|anote|anotar)\s+(?:que\s+)?(.{3,})$/i)
    ||String(q).match(/^\s*(?:nota|anota[cç][aã]o)\s*[:\-]\s*(.+)$/i);
  if(noteAdd&&!/\blista\b/.test(n))return {type:"note",title:cleanSpaces(noteAdd[1])};

  // Consultas: primeiro identifica que o usuário quer VER o que já está salvo.
  if(hasAny("minhas tarefas","meus afazeres","tarefas pendentes","tarefas de hoje","lista de tarefas","listar tarefas","ver tarefas","consultar tarefas","o que tenho para fazer") || /\b(?:quais|que)\s+(?:tarefas|afazeres)\b/.test(n) || /\btenho\s+(?:tarefas|afazeres)\b/.test(n))
    return {type:"list_tasks",date:dateText(q)};
  // Consultas de eventos/agenda, incluindo fala natural como
  // "tem eventos para hoje?", "tem evento pra hoje?" e "há algum compromisso hoje?".
  const asksEventsToday =
    /\b(?:tem|tenho|há|existe|existe algum|tem algum|tenho algum)\s+(?:algum\s+|alguns?\s+|alguma\s+|algumas\s+)?(?:evento|eventos|compromisso|compromissos)\b/.test(n) &&
    /\b(?:hoje|pra hoje|para hoje)\b/.test(n);
  if(
    hasAny("meus compromissos","meus eventos","minha agenda","minha agenda de hoje","compromissos salvos","eventos salvos","listar compromissos","listar eventos","ver compromissos","ver eventos","consultar compromissos","consultar eventos","o que tenho agendado","o que esta agendado","o que está agendado","o que tem na agenda","o que tenho na agenda","tem compromisso","tenho compromisso","tenho compromissos","tem evento","tenho evento","tenho eventos","agenda de hoje","compromissos de hoje","eventos de hoje") ||
    /\b(?:quais|que)\s+(?:os?\s+)?(?:meus?\s+)?(?:compromissos|eventos)\b/.test(n) ||
    /\b(?:tenho|tem)\s+(?:algum|alguns|alguma|algumas|meu|meus|minha|minhas)?\s*(?:compromisso|compromissos|evento|eventos)\b/.test(n) ||
    asksEventsToday
  )
    return {type:"list_events",date:dateText(q)};
  if(hasAny("meus lembretes","listar lembretes","ver lembretes","consultar lembretes"))
    return {type:"list_reminders",date:dateText(q)};
  if(hasAny("meus estudos","estudos salvos","listar estudos","ver estudos","consultar estudos"))
    return {type:"list_studies",date:dateText(q)};
  if(hasAny("minhas oportunidades","oportunidades salvas","listar oportunidades","ver oportunidades","consultar oportunidades"))
    return {type:"list_opportunities"};
  if(hasAny("minhas anotações","minhas anotacoes","notas salvas","listar notas","ver notas","consultar notas"))
    return {type:"list_notes"};
  if(hasAny("meus gastos","meus gastos de hoje","gastos salvos","listar gastos","ver gastos","consultar gastos"))
    return {type:"finance_list",financeType:"gasto",date:dateText(q)};
  if(hasAny("minhas entradas","entradas salvas","listar entradas","ver entradas","consultar entradas"))
    return {type:"finance_list",financeType:"entrada",date:dateText(q)};
  if(hasAny("minhas dívidas","minhas dividas","dívidas salvas","dividas salvas","listar dívidas","listar dividas","ver dívidas","ver dividas","consultar dívidas","consultar dividas"))
    return {type:"finance_list",financeType:"divida",date:dateText(q)};

  // Conclusão/remoção de tarefas.
  if(hasAny("conclua a tarefa","concluir tarefa","marcar tarefa como concluída","marcar tarefa como concluida","terminei a tarefa","tarefa concluída","tarefa concluida")){
    return {type:"complete_task",title:titleAfter(q,[/(?:tarefa)\s+(?:de|para)?\s*(.+)$/i])||q};
  }
  if(hasAny("apague a tarefa","apagar tarefa","exclua a tarefa","excluir tarefa","remova a tarefa","remover tarefa")){
    return {type:"delete_task",title:titleAfter(q,[/(?:tarefa)\s+(?:de|para)?\s*(.+)$/i])||q};
  }

  // Cancelamento/remoção de compromissos e eventos.
  if(hasAny("desmarque o compromisso","desmarcar compromisso","cancele o compromisso","cancelar compromisso","apague o compromisso","apagar compromisso","exclua o compromisso","excluir compromisso","remova o compromisso","remover compromisso","desmarque o evento","desmarcar evento","cancele o evento","cancelar evento","apague o evento","apagar evento","exclua o evento","excluir evento","remova o evento","remover evento")){
    return {type:"delete_event",title:titleAfter(q,[/(?:compromisso|evento)\s+(?:de|para|com)?\s*(.+?)(?:\s+(?:hoje|amanha|amanhã|\d{1,2}[\/-]\d{1,2}))?$/i])||q,date:dateText(q),time:timeText(q)};
  }

  if(/\b(?:saldo|quanto tenho|quanto eu tenho|minhas financas|minhas finanças|resumo financeiro)\b/.test(n))
    return {type:"finance_summary"};

  if(hasAny("entrada","recebi","receber","ganhei","ganho","recebimento","caiu na conta")&&parseAmount(q)>0)
    return {type:"finance",financeType:"entrada",amount:parseAmount(q),title:q,date:dateText(q)};

  if((hasAny("gasto","gastei","gastar","despesa","paguei","pagar")||(hasAny("comprei","compra")&&/\b(?:r\$|reais|real|contos?|pilas?)\b|r\$/.test(n)))&&parseAmount(q)>0)
    return {type:"finance",financeType:"gasto",amount:parseAmount(q),title:q,date:dateText(q)};

  if(hasAny("divida","dívida","devo","devendo","dever")&&parseAmount(q)>0)
    return {type:"finance",financeType:"divida",amount:parseAmount(q),title:q,date:dateText(q)};

  if(actionVerb&&hasAny("oportunidade","chance","vaga","opção","opcao"))
    return {type:"opportunity",title:titleAfter(q,[/oportunidade(?:\s+para|\s+de|\s+sobre)?\s+(.+)$/i,/oportunidade.*?[:\-]\s*(.+)$/i])||q};

  if((actionVerb||hasAny("estudar","estudo"))&&hasAny("estudo","estudar","sessao de estudo","sessão de estudo"))
    return {type:"study",title:titleAfter(q,[/estudo(?:\s+de|\s+sobre|\s+em)?\s+(.+?)(?:\s+(?:por|durante)\s+\d+\s*minutos?)?$/i,/estudar\s+(.+)$/i])||q};

  if(hasAny("lembrete","lembrar","me lembra","não esquecer","nao esquecer","me avisa"))
    return {type:"reminder",title:titleAfter(q,[/lembrete(?:\s+de)?\s+(.+?)(?:\s+(?:hoje|amanha|amanhã|\d{1,2}[\/-]\d{1,2}))?$/i,/lembrar(?:\s+de)?\s+(.+?)(?:\s+(?:hoje|amanha|amanhã))?$/i])||q,date:dateText(q),time:timeText(q)};

  if(hasAny("compromisso","evento","agenda","reunião","reuniao","consulta")&&actionVerb)
    return {type:"event",title:titleAfter(q,[/(?:compromisso|evento)\s+(?:de|para|com)?\s*(.+?)(?:\s+(?:hoje|amanha|amanhã|\d{1,2}[\/-]\d{1,2}))?$/i])||q,date:dateText(q),time:timeText(q)};

  if(actionVerb&&hasAny("tarefa","task","tenho que","preciso fazer","preciso lembrar"))
    return {type:"task",title:titleAfter(q,[/(?:tarefa|task)\s+(?:de|para)?\s*(.+?)(?:\s+(?:hoje|amanha|amanhã))?$/i])||q,date:dateText(q),time:timeText(q)};

  if(hasAny("anote","anotar","guarde","guardar","memorize","lembre","salva isso","guarda isso"))
    return {type:"note",title:q.replace(/^(?:anote|anotar|guarde|guardar|memorize|lembre)\s*/i,"").trim()||q};

  return null;
}

export async function runPrimorisAction(question,owner,opts={}){
  const q=String(question||"").trim();
  if(!q)return null;
  const action=detectAction(q);
  if(!action)return null;
  if(opts.requireLogin&&!owner)return {type:"login_required",answer:"Para guardar isso (anotações, lembretes, lista de compras, tarefas e finanças) você precisa entrar na sua conta. Toque em “Entrar” no menu, leva um minuto."};

  const db=await getDB(owner);

  if(action.type==="list_events"){
    const items=db.events.filter(x=>!x.timer&&(!action.date||x.date===action.date));
    const answer=items.length
      ? "Você tem "+items.length+" compromisso"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.title+(x.date?" em "+x.date:"")+(x.time?" às "+x.time:"")).join("; ")+"."
      : (action.date?"Não há compromissos salvos para "+action.date+".":"Você não tem compromissos salvos.");
    return {type:"list_events",result:items,answer};
  }

  if(action.type==="delete_reminder"){
    const needle=normalize(action.title);
    const index=db.reminders.findIndex(x=>normalize(x.title)===needle||normalize(x.title).includes(needle)||needle.includes(normalize(x.title)));
    if(index<0)return {type:"delete_reminder",answer:"Não encontrei esse lembrete."};
    const [item]=db.reminders.splice(index,1);
    db.tasks=db.tasks.filter(x=>x.id!==item.id);
    db.events=db.events.filter(x=>x.id!==item.id);
    await save(db);
    return {type:"delete_reminder",result:item,answer:"Lembrete “"+item.title+"” apagado."};
  }

  if(action.type==="list_reminders"){
    const items=db.reminders.filter(x=>!action.date||x.date===action.date);
    const answer=items.length
      ? "Você tem "+items.length+" lembrete"+(items.length===1?"":"s")+":\n"+items.map((x,i)=>(i+1)+". "+x.title+(x.date?" — "+formatDateBR(x.date):"")+(x.dueTime?" às "+x.dueTime:"")).join("\n")
      : (action.date?"Não há lembretes salvos para "+action.date+".":"Você não tem lembretes salvos.");
    return {type:"list_reminders",result:items,answer};
  }

  if(action.type==="list_studies"){
    const items=db.studies.filter(x=>!action.date||x.date===action.date);
    const answer=items.length
      ? "Você tem "+items.length+" estudo"+(items.length===1?"":"s")+" salvo"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.title+(x.date?" em "+x.date:"")).join("; ")+"."
      : "Você não tem estudos salvos"+(action.date?" para "+action.date:"")+"."; 
    return {type:"list_studies",result:items,answer};
  }

  if(action.type==="list_opportunities"){
    const items=db.opportunities;
    const answer=items.length
      ? "Você tem "+items.length+" oportunidade"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.title).join("; ")+"."
      : "Você não tem oportunidades salvas.";
    return {type:"list_opportunities",result:items,answer};
  }

  if(action.type==="list_notes"){
    const items=db.notes;
    const answer=items.length
      ? "Você tem "+items.length+(items.length===1?" anotação":" anotações")+" salva"+(items.length===1?"":"s")+":\n"+items.map((x,i)=>(i+1)+". "+x.text).join("\n")
      : "Você não tem anotações salvas.";
    return {type:"list_notes",result:items,answer};
  }

  if(action.type==="finance_list"){
    const items=db.finances.transactions.filter(x=>x.type===action.financeType&&(!action.date||x.date===action.date));
    const total=items.reduce((s,x)=>s+Number(x.amount||0),0);
    const label=action.financeType==="entrada"?"entradas":action.financeType==="gasto"?"gastos":"dívidas";
    const answer=items.length
      ? "Você tem "+items.length+" "+label+" registrad"+(label==="dívidas"?"as":"as")+" no total de "+money(total)+": "+items.map((x,i)=>(i+1)+". "+(x.description||label)+" · "+money(x.amount)+(x.date?" em "+x.date:"")).join("; ")+"."
      : "Você não tem "+label+" registrad"+(label==="dívidas"?"as":"as")+(action.date?" para "+action.date:"")+"."; 
    return {type:"finance_list",result:{items,total},answer};
  }

  if(action.type==="list_tasks"){
    const pending=db.tasks.filter(x=>!x.done);
    const answer=pending.length
      ? "Você tem "+pending.length+" tarefa"+(pending.length===1?"":"s")+" pendente"+(pending.length===1?"":"s")+": "+pending.map((x,i)=>(i+1)+". "+x.title+(x.date?" em "+x.date:"")+(x.dueTime?" às "+x.dueTime:"")).join("; ")+"."
      : "Você não tem tarefas pendentes.";
    return {type:"list_tasks",result:pending,answer};
  }

  if(action.type==="complete_task"){
    const needle=normalize(action.title);
    const item=db.tasks.find(x=>!x.done&&(normalize(x.title)===needle||normalize(x.title).includes(needle)||needle.includes(normalize(x.title))));
    if(!item)return {type:"complete_task",answer:"Não encontrei essa tarefa entre as pendentes."};
    item.done=true; item.completedAt=new Date().toISOString();
    addNotification(db,"Tarefa concluída",item.title,"task");
    await save(db);
    return {type:"complete_task",result:item,answer:"Tarefa “"+item.title+"” marcada como concluída."};
  }

  if(action.type==="delete_task"){
    const needle=normalize(action.title);
    const index=db.tasks.findIndex(x=>normalize(x.title)===needle||normalize(x.title).includes(needle)||needle.includes(normalize(x.title)));
    if(index<0)return {type:"delete_task",answer:"Não encontrei essa tarefa."};
    const [item]=db.tasks.splice(index,1);
    db.reminders=db.reminders.filter(x=>x.id!==item.id);
    await save(db);
    return {type:"delete_task",result:item,answer:"Tarefa “"+item.title+"” removida."};
  }

  if(action.type==="delete_event"){
    const needle=normalize(action.title);
    const candidates=db.events.map((x,index)=>({x,index})).filter(({x})=>{
      const sameTitle=!needle||normalize(x.title)===needle||normalize(x.title).includes(needle)||needle.includes(normalize(x.title));
      const sameDate=!action.date||x.date===action.date;
      const sameTime=!action.time||x.time===action.time;
      return sameTitle&&sameDate&&sameTime;
    });
    if(candidates.length===0)return {type:"delete_event",answer:"Não encontrei esse compromisso entre os eventos salvos."};
    if(candidates.length>1)return {type:"delete_event",result:candidates.map(({x})=>x),answer:"Encontrei mais de um compromisso com esse nome. Informe a data ou o horário para eu desmarcar o correto."};
    const {x,index}=candidates[0];
    db.events.splice(index,1);
    db.notifications=db.notifications.filter(n=>n.eventId!==x.id);
    await save(db);
    return {type:"delete_event",result:x,answer:"Compromisso “"+x.title+"” desmarcado."};
  }

  if(action.type==="shopping_add"){
    const added=[],dup=[];
    for(const text of action.items){
      if(db.shopping.some(x=>!x.done&&normalize(x.text)===normalize(text))){dup.push(text);continue;}
      db.shopping.push({id:randomUUID(),text,done:false,createdAt:new Date().toISOString()});
      added.push(text);
    }
    await save(db);
    const open=db.shopping.filter(x=>!x.done).length;
    let answer=added.length?"Adicionei à lista de compras: "+added.join(", ")+".":"";
    if(dup.length)answer+=(answer?" ":"")+"Já estava na lista: "+dup.join(", ")+".";
    return {type:"shopping_add",result:added,answer:answer+(open===1?" Agora é 1 item.":" Agora são "+open+" itens.")};
  }
  if(action.type==="shopping_list"){
    const items=db.shopping.filter(x=>!x.done);
    return {type:"shopping_list",result:items,answer:items.length?"Sua lista de compras ("+items.length+" "+(items.length===1?"item":"itens")+"):\n"+items.map(x=>"- "+x.text).join("\n"):"Sua lista de compras está vazia."};
  }
  if(action.type==="shopping_remove"||action.type==="shopping_bought"){
    const needle=normalize(action.item);
    const index=db.shopping.findIndex(x=>!x.done&&(normalize(x.text)===needle||normalize(x.text).includes(needle)||needle.includes(normalize(x.text))));
    if(index<0){
      if(action.type==="shopping_bought")return null; // "comprei X" que não está na lista segue o fluxo normal
      return {type:action.type,answer:"Não encontrei “"+action.item+"” na lista de compras."};
    }
    const [item]=db.shopping.splice(index,1);
    await save(db);
    const left=db.shopping.filter(x=>!x.done).length;
    return {type:action.type,result:item,answer:(action.type==="shopping_bought"?"Marquei “"+item.text+"” como comprado e tirei da lista.":"Tirei “"+item.text+"” da lista.")+" Restam "+left+" "+(left===1?"item":"itens")+"."};
  }
  if(action.type==="shopping_clear"){
    const total=db.shopping.length;
    db.shopping=[];
    await save(db);
    return {type:"shopping_clear",answer:total?"Limpei a lista de compras ("+total+" "+(total===1?"item":"itens")+").":"A lista de compras já estava vazia."};
  }
  if(action.type==="note_delete"){
    const idx=action.index-1;
    if(!db.notes[idx])return {type:"note_delete",answer:"Não encontrei a anotação "+action.index+". Peça “mostra minhas anotações” para ver os números."};
    const [item]=db.notes.splice(idx,1);
    await save(db);
    return {type:"note_delete",result:item,answer:"Apaguei a anotação: “"+item.text+"”."};
  }

  if(action.type==="finance_summary"){
    const balance=financeBalance(db.finances);
    const debt=financeDebt(db.finances);
    const income=db.finances.transactions.filter(x=>x.type==="entrada").reduce((s,x)=>s+Number(x.amount||0),0);
    const spent=db.finances.transactions.filter(x=>x.type==="gasto").reduce((s,x)=>s+Number(x.amount||0),0);
    return {type:"finance_summary",result:{balance,income,spent,debt},answer:"Resumo financeiro: saldo "+money(balance)+", entradas "+money(income)+", gastos "+money(spent)+" e dívidas "+money(debt)+"."};
  }

  if(action.type==="finance"){
    const description=String(action.title||"Movimentação registrada pelo Isaac").trim();
    db.finances.transactions.push({id:randomUUID(),description,type:action.financeType,amount:Number(action.amount),category:"Outros",date:action.date||localDateISO(),source:"isaac"});
    addNotification(db,"Finanças atualizadas",description+" · "+money(action.amount),"finance");
    await save(db);
    const label=action.financeType==="entrada"?"Entrada":"Gasto";
    return {type:"finance",result:action,answer:label+" de "+money(action.amount)+" registrada no PRIMORIS."};
  }

  if(action.type==="reminder"){
    const title=String(action.title||"").trim();
    if(!title)return {type:"reminder",answer:"Do que você quer ser lembrado? Diga, por exemplo: “me lembra amanhã às 9h de pagar a conta”."};
    const item={id:randomUUID(),title,date:action.date||null,dueTime:action.time||null,done:false,priority:"media",createdAt:new Date().toISOString(),source:"isaac"};
    db.tasks.push(item);
    db.reminders.push({...item});
    // Lembrete com data e hora também vira evento, para o aviso proativo funcionar.
    if(item.date&&item.dueTime)db.events.push({id:item.id,title:"Lembrete: "+title,date:item.date,time:item.dueTime,description:"",createdAt:item.createdAt,source:"isaac",reminder:true});
    addNotification(db,"Lembrete criado",title,"reminder");
    await save(db);
    const quando=item.date?(" "+(item.date===localDateISO()?"hoje":item.date===addDaysISO(localDateISO(),1)?"amanhã":"em "+formatDateBR(item.date))+(item.dueTime?" às "+item.dueTime:"")):(item.dueTime?" às "+item.dueTime:"");
    return {type:"reminder",result:item,answer:"Combinado! Vou te lembrar de “"+title+"”"+quando+"."+(item.date||item.dueTime?"":" Se quiser um horário, me diga a data e a hora.")};
  }

  if(action.type==="task"||action.type==="reminder"){
    const title=String(action.title||"").trim();
    if(!title)return {type:action.type,answer:"Qual é o título da tarefa?"};
    const item={id:randomUUID(),title,date:action.date||null,dueTime:action.time||null,done:false,priority:"media",createdAt:new Date().toISOString(),source:"isaac"};
    db.tasks.push(item);
    if(action.type==="reminder")db.reminders.push({...item});
    addNotification(db,"Tarefa criada",title,action.type);
    await save(db);
    return {type:action.type,result:item,answer:(action.type==="reminder"?"Lembrete":"Tarefa")+" “"+title+"” registrado no PRIMORIS."};
  }

  if(action.type==="study"){
    const title=String(action.title||"").trim();
    db.studies.push({id:randomUUID(),title,kind:"matéria",minutes:0,date:action.date||localDateISO(),notes:"",createdAt:new Date().toISOString(),source:"isaac"});
    await save(db);
    return {type:"study",result:{title},answer:"Estudo “"+title+"” salvo no PRIMORIS."};
  }

  if(action.type==="opportunity"){
    const title=String(action.title||"").trim();
    db.opportunities.push({id:randomUUID(),title,link:"",notes:"",date:new Date().toISOString(),source:"isaac"});
    await save(db);
    return {type:"opportunity",result:{title},answer:"Oportunidade “"+title+"” salva no PRIMORIS."};
  }

  if(action.type==="event"){
    const title=String(action.title||"").trim();
    const item={id:randomUUID(),title,date:action.date||null,time:action.time||null,description:"",createdAt:new Date().toISOString(),source:"isaac"};
    db.events.push(item);
    addNotification(db,"Compromisso registrado",title, "event");
    await save(db);
    return {type:"event",result:item,answer:action.date&&action.time?"Compromisso “"+title+"” registrado para "+action.date+" às "+action.time+".":"Compromisso “"+title+"” registrado no PRIMORIS."};
  }

  if(action.type==="note"){
    const title=String(action.title||"").trim();
    if(!title)return {type:"note",answer:"O que você quer que eu anote?"};
    db.notes.push({id:randomUUID(),text:title,createdAt:new Date().toISOString(),source:"isaac"});
    await save(db);
    return {type:"note",result:{text:title},answer:"Anotado: “"+title+"”. Você tem "+db.notes.length+" anotaç"+(db.notes.length===1?"ão":"ões")+"."};
  }

  return null;
}

export async function saveProactiveNotification(notification,owner){
  const db=await getDB(owner);
  const item={
    id:String(notification?.id||randomUUID()),
    title:String(notification?.title||"Plano próximo"),
    message:String(notification?.message||""),
    type:"proactive",
    eventId:notification?.eventId||null,
    createdAt:notification?.createdAt||new Date().toISOString(),
    read:false
  };
  db.notifications.unshift(item);
  db.notifications=db.notifications.slice(0,50);
  await save(db);
  return item;
}

export async function hasNotification(id,owner){
  const db=await getDB(owner);
  return db.notifications.some(x=>x.id===String(id));
}

export async function recentProactiveNotifications(limit=10,owner){
  const db=await getDB(owner);
  return db.notifications.filter(x=>x?.type==="proactive"&&!x.read).slice(0,Math.max(1,Number(limit)||10)).map(x=>({
    id:x.id,title:String(x.title||""),message:String(x.message||""),type:String(x.type||"proactive"),eventId:x.eventId||null,createdAt:x.createdAt||null
  }));
}

export async function recentNotes(limit=30,owner){
  const db=await getDB(owner);
  return db.notes.slice(-Math.max(1,Number(limit)||30)).map(x=>({
    id:x.id,
    text:String(x.text||""),
    createdAt:x.createdAt||null
  }));
}

export async function checkUpcomingEvents({now=new Date(),windowMinutes=60,graceMinutes=0,owner}={}){
  const db=await getDB(owner);
  const current=now instanceof Date?now:new Date(now);
  const horizon=new Date(current.getTime()+Math.max(1,Number(windowMinutes)||60)*60000);
  const upcoming=[];
  for(const event of db.events){
    if(!event?.date)continue;
    const date=String(event.date).slice(0,10);
    const time=event.time?String(event.time).slice(0,5):null;
    let start;
    if(time){
      start=zonedToDate(date,time);
    }else{
      start=zonedToDate(date,"08:00");
    }
    if(Number.isNaN(start.getTime()))continue;
    const delta=start.getTime()-current.getTime();
    // Lembrete avisa na hora marcada (até 1 min antes); compromissos avisam com a antecedência pedida.
    const lead=event.reminder?60000:horizon.getTime()-current.getTime();
    if(delta<-Math.max(0,graceMinutes)*60000||delta>lead)continue;
    const minutes=Math.max(0,Math.round(delta/60000));
    const stamp=start.toISOString().slice(0,16);
    const sentKey=event.proactiveSentAt||"";
    if(sentKey===stamp)continue;
    upcoming.push({event,minutes,start,sentKey});
  }
  return upcoming;
}

// ---- Aviso de reserva do timer do app: vira um lembrete invisível (não aparece em compromissos) que o push já entende ----
const hhmm=d=>new Intl.DateTimeFormat("en-GB",{timeZone:TZ,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);
export async function scheduleTimerEvent({owner,id,endsAt,title},{now=Date.now()}={}){
  const end=Number(endsAt);
  const key="timer:"+String(id||"").slice(0,40);
  if(!id||!Number.isFinite(end)||end<=now||end-now>24*3600*1000+60000)return {ok:false,error:"datas"};
  const db=await getDB(owner);
  db.events=db.events.filter(x=>x.id!==key);
  // O aviso dispara até 1 min antes da hora cheia marcada; por isso marcamos 1 min depois do fim, arredondado para cima: nunca adianta.
  const at=new Date(Math.ceil((end+60000)/60000)*60000);
  const name=String(title||"Timer acabou").replace(/\s+/g," ").trim().slice(0,100)||"Timer acabou";
  db.events=db.events.filter(x=>!(x.timer&&zonedToDate(x.date,x.time).getTime()<now-3600000));
  if(db.events.filter(x=>x.timer).length>=10)return {ok:false,error:"limite"};
  db.events.push({id:key,title:"Lembrete: "+name,date:localDateISO(at),time:hhmm(at),description:"",createdAt:new Date(now).toISOString(),source:"isaac-timer",reminder:true,timer:true});
  await save(db);
  return {ok:true};
}
export async function cancelTimerEvent({owner,id}){
  const db=await getDB(owner);
  const key="timer:"+String(id||"").slice(0,40);
  const before=db.events.length;
  db.events=db.events.filter(x=>x.id!==key);
  if(db.events.length!==before)await save(db);
  return {ok:true,removed:before-db.events.length};
}

export async function markEventProactive(eventId,stamp,owner){
  const db=await getDB(owner);
  const item=db.events.find(x=>x.id===eventId);
  if(!item)return false;
  item.proactiveSentAt=stamp;
  await save(db);
  return true;
}

export async function primorisStats(owner){
  const db=await getDB(owner);
  return {
    finances:db.finances.transactions.length,
    tasks:db.tasks.length,
    reminders:db.reminders.length,
    studies:db.studies.length,
    opportunities:db.opportunities.length,
    events:db.events.length,
    notes:db.notes.length,
    notifications:db.notifications.filter(x=>!x.read).length,
    balance:financeBalance(db.finances)
  };
}

export async function getUserDb(owner){return getDB(owner);}
export function persistUserDb(db){return save(db);}

// ---- Painel "Minhas coisas": lista e edita o que a pessoa já guardou (lembretes/tarefas, compras, notas) ----
export async function panelData(owner){
  const db=await getDB(owner);
  const byDate=(a,b)=>String((a.date||"9999")+(a.dueTime||"")).localeCompare(String((b.date||"9999")+(b.dueTime||"")));
  return {
    tasks:db.tasks.slice().sort((a,b)=>(a.done===b.done?byDate(a,b):(a.done?1:-1))).slice(0,200).map(t=>({id:t.id,title:t.title,date:t.date||null,time:t.dueTime||null,done:!!t.done})),
    shopping:db.shopping.slice().sort((a,b)=>(a.done===b.done?0:(a.done?1:-1))).slice(0,300).map(s=>({id:s.id,text:s.text,done:!!s.done})),
    notes:db.notes.slice().reverse().slice(0,200).map(n=>({id:n.id,text:n.text,createdAt:n.createdAt}))
  };
}
export async function panelAction(owner,{kind,id,op}){
  const db=await getDB(owner);
  id=String(id||"");
  const lists={tasks:["tasks","reminders"],shopping:["shopping"],notes:["notes"]}[kind];
  if(!lists||!id)return {ok:false,error:"Pedido inválido."};
  const main=db[lists[0]].find(x=>x.id===id);
  if(!main)return {ok:false,error:"Item não encontrado."};
  if(op==="toggle"&&kind!=="notes"){
    const done=!main.done;
    for(const l of lists)for(const x of db[l])if(x.id===id){x.done=done;if(kind==="tasks")x.completedAt=done?new Date().toISOString():undefined;}
  }else if(op==="delete"){
    for(const l of lists)db[l]=db[l].filter(x=>x.id!==id);
    if(kind==="tasks")db.events=db.events.filter(x=>x.id!==id);
  }else return {ok:false,error:"Ação inválida."};
  await save(db);
  return {ok:true};
}
