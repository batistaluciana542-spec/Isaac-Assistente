import { withRetry, httpError } from "./resilience.js";

const MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
const SYSTEM = [
  "Atue como especialista em IA e como camada de entendimento do Isaac.",
  "REGRA DE IDIOMA: todo conteúdo de resposta e interpretação deve seguir português do Brasil (pt-BR). Nunca responda em inglês.",
  "Quero raciocínio, lógica e compreensão de contexto, não imitação de estilo.",
  "Interprete português brasileiro informal, inclusive fala transcrita.",
  "Não diga que uma ação foi executada. Apenas interprete.",
  "Retorne SOMENTE JSON válido, sem markdown.",
  "Campos: intent, title, amount, date, time, query.",
  "Intents: CRIAR_TAREFA, LISTAR_TAREFAS, CONCLUIR_TAREFA, CRIAR_EVENTO, LISTAR_EVENTOS, CANCELAR_EVENTO, CRIAR_LEMBRETE, LISTAR_LEMBRETES, CRIAR_ESTUDO, CRIAR_OPORTUNIDADE, CRIAR_NOTA, REGISTRAR_ENTRADA, REGISTRAR_GASTO, REGISTRAR_DIVIDA, CONSULTAR_SALDO, LISTAR_FINANCAS, PESQUISAR_WEB, CONVERSA.",
  "Se faltar informação necessária, preserve o que existe e não invente.",
  "As respostas do Isaac devem ser curtas, diretas e sem introduções longas. Foque apenas no essencial."
].join("\n");

function extractJson(text){
  const s=String(text||"").trim();
  try{return JSON.parse(s)}catch{}
  const m=s.match(/\{[\s\S]*\}/);
  if(!m)return null;
  try{return JSON.parse(m[0])}catch{return null}
}

export async function understandWithLlama(input, context=""){
  const key=process.env.GROQ_API_KEY;
  if(!key)return null;
  const prompt=context ? "Contexto recente:\n"+context.slice(0,4000)+"\n\nSolicitação atual:\n"+input : input;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
    const r=await fetch("https://api.groq.com/openai/v1/chat/completions",{
      method:"POST",
      headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
      signal:controller.signal,
      body:JSON.stringify({model:MODEL,temperature:0.1,max_tokens:350,messages:[{role:"system",content:SYSTEM},{role:"user",content:prompt}]})
    });
    if(!r.ok)return null;
    const j=await r.json();
    const parsed=extractJson(j?.choices?.[0]?.message?.content);
    return parsed&&typeof parsed==="object"?parsed:null;
  }catch{return null}
  finally{clearTimeout(timer)}
}

export async function summarizeWithLlama(input, context=""){
  return understandWithLlama(input, context);
}
