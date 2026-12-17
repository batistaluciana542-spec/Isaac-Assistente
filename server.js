 const stableKnowledge=!explicitResearch&&!/\b(atual|atualmente|hoje|agora|presidente atual|últim[oa]|recentemente|not[ií]cia|not[ií]cias|recente)\b/i.test(contextualQuestion)
  ?deterministicKnowledgeFallback:null;
 // Se já existe conhecimento local estável, não faça WEB_FALLBACK. Isso elimina
 // a espera de 20+ segundos observada em perguntas básicas como "o que é uma IA?"
 // e "por que o céu parece azul?". Pesquisa explícita ou informação temporal
 // continua passando pela web.
 let researchMode=!memoryIntent&&!deterministicAction&&!stableKnowledge&&!isSimpleGreeting;
 if(stableKnowledge)progress("conhecimento","Conhecimento local disponível como fallback");
 const asksLocation=/\b(onde|cidade|localiza[cç][aã]o|perto|pr[oó]ximo|clima|tempo|temperatura|previs[aã]o)\b/i.test(q);
 const place=asksLocation?(b.location?.city?b.location.city+" "+(b.location.region||""):await locationName(b.location)):"";
 const interpreted=analysis.resolvedQuestion||contextualQuestion;
 const modelResearchQuery=String(parsedIntent?.intent||"").toUpperCase()==="PESQUISAR_WEB"&&String(parsedIntent?.query||"").trim()?String(parsedIntent.query).trim():interpreted;
 const timeScope=String(parsedIntent?.timeScope||"").toUpperCase();
 const temporalInstruction=timeScope==="CURRENT_FUTURE"?" Priorize informações atuais e futuras; não responda com história antiga.":timeScope==="HISTORICAL"?" Priorize informações históricas.":"";
 const researchQuestion=place?(modelResearchQuery+" "+place+temporalInstruction).trim():(modelResearchQuery+temporalInstruction).trim();
 let r={queries:[],searchQuery:"",sources:[],analysis:{totalSources:0},conflicts:[],followups:[]},searched=false;
 if(researchMode){
  searched=true;
  progress("pesquisando","Não encontrei uma resposta local suficiente. Pesquisando na web para tentar ajudar");
  log("WEB_FALLBACK","Pesquisa automática acionada por falta de conhecimento local",{question:q.slice(0,1000),reason:explicitResearch?"pesquisa_explicita":statementNeedsResearch?"problema_declarado":needsAnswer?"pergunta_sem_resposta":"resposta_local_indisponivel"});
  try{
   const researchBudgetMs=Math.max(8000,Math.min(Number(process.env.ISAAC_RESEARCH_TIMEOUT_MS)||15000,20000));
   r=await Promise.race([
    research(researchQuestion,conversationContext),
    new Promise((_,reject)=>setTimeout(()=>reject(new Error("Pesquisa excedeu o limite de "+researchBudgetMs+"ms.")),researchBudgetMs))
   ]);
  }catch(e){
   log("RESEARCH","Pesquisa interrompida pelo limite de tempo",{sessionId,timeoutMs:Number(process.env.ISAAC_RESEARCH_TIMEOUT_MS)||15000,error:String(e?.message||e).slice(0,300)});
   r={queries:[researchQuestion],searchQuery:researchQuestion,sources:[],analysis:{totalSources:0},conflicts:[],followups:[],researchQuality:{failed:true,timeout:true}};
  }
  progress("sintetizando","Organizando as informações encontradas");
 } else {
  progress("raciocinando","Construindo a resposta com o conhecimento local");
 }
 let answer="";
 const greetingAnswer=/^(?:oi|ola|olá|bom dia|boa tarde|boa noite|hey|e ai|e aí|fala ai|fala aí)(?:\s+isaac)?[!?.,\s]*$/i.test(String(rawQuestion||"").trim())
  ?"Olá! Sou o Isaac. Como posso ajudar?"
  :"";
 if(greetingAnswer){
  answer=greetingAnswer;
 }else if(stableKnowledge){
  answer=stableKnowledge;
 }
 if(!answer){
  if(researchMode)answer=await synthesizeResearch(researchQuestion,r,null);
  else answer=initialLocalAnswer;
 }
 if(longTermContext && !memoryIntent){ /* memória é contexto interno e não deve vazar para a resposta */ }

 if(!answer)answer=researchMode?await synthesizeResearch(researchQuestion,r,null):"Ainda não tenho conhecimento local suficiente para responder isso.";

 const genericFailure=/^(ainda não tenho conhecimento local suficiente para responder isso|ainda nao tenho conhecimento local suficiente para responder isso|não consegui confirmar essa informação agora\. tente novamente quando o modelo local estiver disponível\.?|não consegui consultar fontes agora, mas também não vou deixar você sem resposta\. minha base local não conseguiu confirmar essa informação\.?|não consegui concluir a resposta agora, mas o isaac continua disponível\.?|não consegui processar sua mensagem no momento\.?|entendi\. tô acompanhando você\. continua de onde parou\.?|entendi\. estou acompanhando você\. continue de onde parou\.?)$/i.test(String(answer||"").trim());
 if(researchMode&&genericFailure){
  const deterministicKnowledge=localKnowledgeFallback(contextualQuestion);
  if(deterministicKnowledge){
   answer=deterministicKnowledge;
   log("FALLBACK","Resposta factual recuperada pelo núcleo local",{sessionId,question:contextualQuestion.slice(0,500),source:"localKnowledgeFallback"});
  }else if(localModelConfigured()&&(r.sources||[]).length){
   try{
    const evidence=(r.sources||[]).slice(0,3).map((s,i)=>"[FONTE "+(i+1)+"] "+String(s.title||"").trim()+"\n"+String(s.content||s.snippet||"").replace(/\s+/g," ").trim().slice(0,1800)).join("\n\n");
    const retry=await askLocalModel({
     messages:[
      {role:"system",content:"Você é o redator factual do Isaac. Responda diretamente à pergunta em português do Brasil usando as evidências abaixo. Não diga que não conseguiu responder, não mencione o processo interno e não copie as fontes. Se as evidências realmente não sustentarem a resposta, diga apenas que não foi possível confirmar."},
      {role:"user",content:"PERGUNTA:\n"+String(contextualQuestion||"")+"\n\nEVIDÊNCIAS:\n"+evidence}
     ],
     temperature:0.1,maxTokens:260,
     timeoutMs:Math.min(Number(process.env.ISAAC_LOCAL_MODEL_TIMEOUT_MS)||12000,12000)
    });
    if(retry&&retry.trim()&&!genericFailure.test(retry.trim()))answer=retry.trim();
   }catch(e){logError(e,{route:"research-short-retry",sessionId});}
  }
 }

 const grokContext=historyPrompt(buildTokenBoundedHistory(conversationContext,rawQuestion).messages)+"\\n\\nAPRENDIZADOS PERSISTENTES RELEVANTES:\\n"+persistentLearningContext;
 const originalIsaacAnswer=answer;
 const groqGateAll=String(process.env.ISAAC_GROQ_GATE_ALL||"false").toLowerCase()==="true";
 const groqMustApprove=isGroqEnabled()&&grokConfigured()&&groqGateAll;
 let grokResult=null;
 let firstIsaacAnswer=answer;
 let secondIsaacAnswer="";
 let secondReview=null;
 
 // GATE OBRIGATÓRIO: quando o Groq está configurado, nenhuma resposta factual
 // do Isaac é liberada antes de receber a avaliação dele.
 if(groqMustApprove){
  progress("revisando","Enviando a resposta do Isaac ao Groq para autorização");
  grokResult=await consultGrokBeforeReply({
   sessionId,
   question:rawQuestion,
   draft:firstIsaacAnswer,
   intent:analysis.intent||parsedKind,
   context:grokContext,
   memory
  });
 
  const gateReceived=Boolean(grokResult?.grok);
  const approved=gateReceived&&grokResult.correct===true&&!isNonAnswerResponse(firstIsaacAnswer);
  log("GROK","GATE DE PERMISSÃO concluído",{
   sessionId,
   approved,
   received:gateReceived,
   correct:grokResult?.correct===true,
   confidence:Number(grokResult?.answerConfidence||0),
   severity:grokResult?.severity||"unknown",
   question:String(rawQuestion||"").slice(0,1000)
  });