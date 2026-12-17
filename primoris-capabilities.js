import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const FILE=process.env.ISAAC_PRIMORIS_FILE||path.join(process.cwd(),"isaac-primoris-data.json");
const SUPABASE_URL=String(process.env.SUPABASE_URL||"").replace(/\/$/,"");
const SUPABASE_KEY=String(process.env.SUPABASE_SERVICE_ROLE_KEY||"");
const SUPABASE_TABLE=String(process.env.ISAAC_SUPABASE_TABLE||"isaac_primoris_state");
const SUPABASE_ID="default";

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
  notifications:[]
};

let dbPromise=null;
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
    notifications:Array.isArray(raw.notifications)?raw.notifications:[]
  };
}

async function load(){
  if(hasSupabasePersistence()){
    try{
      const rows=await supabaseRequest(encodeURIComponent(SUPABASE_TABLE)+"?id=eq."+encodeURIComponent(SUPABASE_ID)+"&select=data&limit=1");
      if(Array.isArray(rows)&&rows[0]?.data)return normalizeDB(rows[0].data);
      const fresh=cloneDefault();
      await supabaseRequest(encodeURIComponent(SUPABASE_TABLE),{
        method:"POST",
        headers:{Prefer:"resolution=merge-duplicates,return=minimal"},
        body:JSON.stringify({id:SUPABASE_ID,data:fresh,updated_at:new Date().toISOString()})
      });
      return fresh;
    }catch{}
  }
  try{
    return normalizeDB(JSON.parse(await fs.readFile(FILE,"utf8")));
  }catch{return cloneDefault();}
}

async function getDB(){
  if(!dbPromise)dbPromise=load();
  return dbPromise;
}

function save(db){
  saveQueue=saveQueue.then(async()=>{
    if(hasSupabasePersistence()){
      try{
        await supabaseRequest(encodeURIComponent(SUPABASE_TABLE),{
          method:"POST",
          headers:{Prefer:"resolution=merge-duplicates,return=minimal"},
          body:JSON.stringify({id:SUPABASE_ID,data:db,updated_at:new Date().toISOString()})
        });
        return;
      }catch{}
    }
    const tmp=FILE+".tmp";
    await fs.writeFile(tmp,JSON.stringify(db,null,2),"utf8");
    await fs.rename(tmp,FILE);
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

function dateText(text){
  const n=normalize(text);
  const now=new Date();
  if(/\bhoje\b/.test(n))return now.toISOString().slice(0,10);
  if(/\bamanha\b/.test(n)){now.setDate(now.getDate()+1);return now.toISOString().slice(0,10);}
  if(/\bontem\b/.test(n)){now.setDate(now.getDate()-1);return now.toISOString().slice(0,10);}
  const m=String(text||"").match(/\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/);
  if(m){
    let y=m[3]?Number(m[3]):now.getFullYear();
    if(y<100)y+=2000;
    return y+"-"+String(Number(m[2])).padStart(2,"0")+"-"+String(Number(m[1])).padStart(2,"0");
  }
  return null;
}

function timeText(text){
  const m=String(text||"").match(/\b([01]?\d|2[0-3])(?:[:h]([0-5]\d))?\s*(?:h(?:oras?)?)?\b/i);
  return m?String(Number(m[1])).padStart(2,"0")+":"+String(Number(m[2]||0)).padStart(2,"0"):null;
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

  if(hasAny("gasto","gastei","gastar","despesa","paguei","pagar","comprei","compra")&&parseAmount(q)>0)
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

export async function runPrimorisAction(question){
  const q=String(question||"").trim();
  if(!q)return null;
  const action=detectAction(q);
  if(!action)return null;

  const db=await getDB();

  if(action.type==="list_events"){
    const items=db.events.filter(x=>!action.date||x.date===action.date);
    const answer=items.length
      ? "Você tem "+items.length+" compromisso"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.title+(x.date?" em "+x.date:"")+(x.time?" às "+x.time:"")).join("; ")+"."
      : (action.date?"Não há compromissos salvos para "+action.date+".":"Você não tem compromissos salvos.");
    return {type:"list_events",result:items,answer};
  }

  if(action.type==="list_reminders"){
    const items=db.reminders.filter(x=>!action.date||x.date===action.date);
    const answer=items.length
      ? "Você tem "+items.length+" lembrete"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.title+(x.date?" em "+x.date:"")+(x.dueTime?" às "+x.dueTime:"")).join("; ")+"."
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
      ? "Você tem "+items.length+" anotação"+(items.length===1?"":"ões")+" salva"+(items.length===1?"":"s")+": "+items.map((x,i)=>(i+1)+". "+x.text).join("; ")+"."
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

  if(action.type==="finance_summary"){
    const balance=financeBalance(db.finances);
    const debt=financeDebt(db.finances);
    const income=db.finances.transactions.filter(x=>x.type==="entrada").reduce((s,x)=>s+Number(x.amount||0),0);
    const spent=db.finances.transactions.filter(x=>x.type==="gasto").reduce((s,x)=>s+Number(x.amount||0),0);
    return {type:"finance_summary",result:{balance,income,spent,debt},answer:"Resumo financeiro: saldo "+money(balance)+", entradas "+money(income)+", gastos "+money(spent)+" e dívidas "+money(debt)+"."};
  }

  if(action.type==="finance"){
    const description=String(action.title||"Movimentação registrada pelo Isaac").trim();
    db.finances.transactions.push({id:randomUUID(),description,type:action.financeType,amount:Number(action.amount),category:"Outros",date:action.date||new Date().toISOString().slice(0,10),source:"isaac"});
    addNotification(db,"Finanças atualizadas",description+" · "+money(action.amount),"finance");
    await save(db);
    const label=action.financeType==="entrada"?"Entrada":"Gasto";
    return {type:"finance",result:action,answer:label+" de "+money(action.amount)+" registrada no PRIMORIS."};
  }

  if(action.type==="task"||action.type==="reminder"){
    const title=String(action.title||"").trim();
    if(!title)return {type:action.type,answer:"Qual é o título da tarefa?"};
    const item={id:randomUUID(),title,date:action.date||null,dueTime:action.time||null,done:false,priority:"media",createdAt:new Date().toISOString(),source:"isaac"};
    db.tasks.push(item);
    if(action.type==="reminder")db.reminders.push({...item});
    addNotification(db,action.type==="reminder"?"Lembrete criado":"Tarefa criada",title,action.type);
    await save(db);
    return {type:action.type,result:item,answer:(action.type==="reminder"?"Lembrete":"Tarefa")+" “"+title+"” registrado no PRIMORIS."};
  }

  if(action.type==="study"){
    const title=String(action.title||"").trim();
    db.studies.push({id:randomUUID(),title,kind:"matéria",minutes:0,date:action.date||new Date().toISOString().slice(0,10),notes:"",createdAt:new Date().toISOString(),source:"isaac"});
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
    db.notes.push({id:randomUUID(),text:title,createdAt:new Date().toISOString(),source:"isaac"});
    await save(db);
    return {type:"note",result:{text:title},answer:"Anotação salva na memória do PRIMORIS."};
  }

  return null;
}

export async function saveProactiveNotification(notification){
  const db=await getDB();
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

export async function hasNotification(id){
  const db=await getDB();
  return db.notifications.some(x=>x.id===String(id));
}

export async function recentProactiveNotifications(limit=10){
  const db=await getDB();
  return db.notifications.filter(x=>x?.type==="proactive"&&!x.read).slice(0,Math.max(1,Number(limit)||10)).map(x=>({
    id:x.id,title:String(x.title||""),message:String(x.message||""),type:String(x.type||"proactive"),eventId:x.eventId||null,createdAt:x.createdAt||null
  }));
}

export async function recentNotes(limit=30){
  const db=await getDB();
  return db.notes.slice(-Math.max(1,Number(limit)||30)).map(x=>({
    id:x.id,
    text:String(x.text||""),
    createdAt:x.createdAt||null
  }));
}

export async function checkUpcomingEvents({now=new Date(),windowMinutes=60}={}){
  const db=await getDB();
  const current=now instanceof Date?now:new Date(now);
  const horizon=new Date(current.getTime()+Math.max(1,Number(windowMinutes)||60)*60000);
  const upcoming=[];
  for(const event of db.events){
    if(!event?.date)continue;
    const date=String(event.date).slice(0,10);
    const time=event.time?String(event.time).slice(0,5):null;
    let start;
    if(time){
      start=new Date(date+"T"+time+":00");
    }else{
      start=new Date(date+"T08:00:00");
    }
    if(Number.isNaN(start.getTime()))continue;
    const delta=start.getTime()-current.getTime();
    if(delta<0||delta>horizon.getTime()-current.getTime())continue;
    const minutes=Math.max(0,Math.round(delta/60000));
    const stamp=start.toISOString().slice(0,16);
    const sentKey=event.proactiveSentAt||"";
    if(sentKey===stamp)continue;
    upcoming.push({event,minutes,start,sentKey});
  }
  return upcoming;
}

export async function markEventProactive(eventId,stamp){
  const db=await getDB();
  const item=db.events.find(x=>x.id===eventId);
  if(!item)return false;
  item.proactiveSentAt=stamp;
  await save(db);
  return true;
}

export async function primorisStats(){
  const db=await getDB();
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
