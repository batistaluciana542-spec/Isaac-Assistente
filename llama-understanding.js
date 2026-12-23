import { groqModel, groqTune } from "./groq-model.js";
import { withRetry, httpError } from "./resilience.js";

const MODEL = groqModel();
const QWEN_MODEL = process.env.QWEN_MODEL || "qwen/qwen3.8-27b:free";
const QWEN_BASE_URL = process.env.QWEN_BASE_URL || "https://openrouter.ai/api/v1";

const SYSTEM = [
  "Atue como especialista em IA e como camada de entendimento do Isaac.",
  "REGRA DE IDIOMA: todo conteúdo de resposta e interpretação deve seguir português do Brasil (pt-BR). Nunca responda em inglês.",
  "Quero compreensão de intenção e contexto, não imitação de estilo.",
  "Interprete português brasileiro natural e informal, inclusive fala transcrita, erros de transcrição, abreviações, gírias, frases incompletas e perguntas indiretas.",
  "Pense no significado da solicitação como um assistente humano faria. Não exija palavras exatas nem comandos prontos.",
  "A tarefa principal é descobrir O QUE O USUÁRIO QUER QUE O ISAAC FAÇA. Se houver uma ação implícita, escolha a intenção correspondente.",
  "Use o contexto recente para resolver referências como isso, aquilo, esse compromisso, aquele evento, amanhã, hoje, ontem, mais tarde e horários.",
  "Para datas relativas, retorne exatamente hoje, amanhã ou ontem quando isso for o que o usuário disse.",
  "Para eventos, tarefas, lembretes, estudos, oportunidades e notas, extraia o título mesmo quando a frase estiver em ordem incomum.",
  "Para finanças, extraia o valor mesmo quando escrito por extenso ou em fala natural.",
  "Para pesquisas, coloque no campo query aquilo que precisa ser pesquisado.",
  "Não diga que uma ação foi executada. Apenas interprete.",
  "Retorne SOMENTE JSON válido, sem markdown.",
  "Campos obrigatórios: intent. Campos opcionais: title, amount, date, time, query.",
  "Intents: CRIAR_TAREFA, LISTAR_TAREFAS, CONCLUIR_TAREFA, EXCLUIR_TAREFA, CRIAR_EVENTO, LISTAR_EVENTOS, CANCELAR_EVENTO, CRIAR_LEMBRETE, LISTAR_LEMBRETES, CRIAR_ESTUDO, CRIAR_OPORTUNIDADE, CRIAR_NOTA, REGISTRAR_ENTRADA, REGISTRAR_GASTO, REGISTRAR_DIVIDA, CONSULTAR_SALDO, LISTAR_FINANCAS, PESQUISAR_WEB, CALCULO_IDADE, MATEMATICA, CONVERSA.",
  "Exemplos: \"tem alguma coisa marcada pra hoje?\" => LISTAR_EVENTOS + date hoje; \"tira o compromisso da consulta amanhã\" => CANCELAR_EVENTO + title consulta + date amanhã; \"anota que preciso estudar matemática\" => CRIAR_NOTA + title preciso estudar matemática; \"coloca 30 reais de gasto ontem\" => REGISTRAR_GASTO + amount 30 + date ontem; \"meu irmão tem 10 e eu 15, quantos anos de diferença?\" => CALCULO_IDADE; \"quanto é seis vezes seis?\" => MATEMATICA; \"o que é evangelismo?\" => PESQUISAR_WEB + query o que é evangelismo.",
  "CONVERSA também inclui observações, comentários, reclamações, estados do ambiente e frases declarativas que não pedem uma ação. Exemplos: \"meu ventilador está muito forte\" => CONVERSA; \"está muito calor aqui\" => CONVERSA; \"meu celular está carregando\" => CONVERSA.",
  "Quando a pessoa apenas comenta algo, não transforme a frase em pergunta, pesquisa ou pedido de conhecimento. Não responda que não tem conhecimento apenas porque a frase não contém uma pergunta.",
  "Se não houver ação clara, use CONVERSA. Se houver ação, não use CONVERSA.",
  "Se faltar informação, preserve o que existe e não invente. Ainda assim, escolha a intenção mais provável.",
  "Não produza resposta ao usuário, apenas a interpretação estruturada."
].join("\n");

function extractJson(text){
  const s=String(text||"").trim();
  try{return JSON.parse(s)}catch{}
  const m=s.match(/\{[\s\S]*\}/);
  if(!m)return null;
  try{return JSON.parse(m[0])}catch{return null}
}

async function callOpenAICompatible({key,baseUrl,model,input,context}){
  if(!key)return null;
  const prompt=context ? "Contexto recente:\n"+context.slice(0,4000)+"\n\nSolicitação atual:\n"+input : input;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
    const r=await fetch(baseUrl.replace(/\/$/,"")+"/chat/completions",{
      method:"POST",
      headers:{
        "Authorization":"Bearer "+key,
        "Content-Type":"application/json",
        "HTTP-Referer":"https://one-money.onrender.com",
        "X-Title":"Isaac Core"
      },
      signal:controller.signal,
      body:JSON.stringify(/groq\.com/.test(baseUrl)?groqTune({
        model,
        temperature:0.1,
        max_tokens:350,
        messages:[{role:"system",content:SYSTEM},{role:"user",content:prompt}]
      }):{
        model,
        temperature:0.1,
        max_tokens:350,
        messages:[{role:"system",content:SYSTEM},{role:"user",content:prompt}]
      })
    });
    if(!r.ok)return null;
    const j=await r.json();
    const parsed=extractJson(j?.choices?.[0]?.message?.content);
    return parsed&&typeof parsed==="object"?parsed:null;
  }catch{return null}
  finally{clearTimeout(timer)}
}

export async function understandWithLlama(input, context=""){
  const qwen=await callOpenAICompatible({
    key:process.env.QWEN_API_KEY,
    baseUrl:QWEN_BASE_URL,
    model:QWEN_MODEL,
    input,
    context
  });
  if(qwen)return qwen;

  return callOpenAICompatible({
    key:process.env.GROQ_API_KEY,
    baseUrl:"https://api.groq.com/openai/v1",
    model:MODEL,
    input,
    context
  });
}

export async function summarizeWithLlama(input, context=""){
  return understandWithLlama(input, context);
}
