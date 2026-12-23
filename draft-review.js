// O Isaac responde primeiro (com o que ele próprio sabe e achou nas fontes). O Groq só revisa.
// Se o revisor não responder dentro do prazo (padrão 4 s), vale o rascunho do Isaac.
const NON_ANSWER = /^(não consegui|nao consegui|não posso|nao posso|ainda não tenho|ainda nao tenho)\b/i;

export const REVIEW_SYSTEM = "Você é o revisor do Isaac, um assistente em português do Brasil. Você recebe a PERGUNTA, o RASCUNHO escrito pelo Isaac e TRECHOS DAS FONTES. " +
  "Diga se o rascunho responde corretamente à pergunta e se está apoiado nas fontes. Responda SOMENTE com JSON, sem texto extra, neste formato: " +
  '{"veredito":"ok"} quando estiver certo, ou {"veredito":"corrigir","resposta":"..."} quando estiver errado, incompleto ou fora do assunto. ' +
  "Em 'corrigir', escreva a resposta certa em português, direta e curta (até 5 frases), usando só as fontes e sem inventar nada. Nunca mencione revisão, rascunho ou fontes no texto da resposta.";

export function parseReview(raw) {
  const text = String(raw || "").replace(/```(?:json)?/gi, "").trim();
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const v = String(j.veredito || j.verdict || "").toLowerCase();
    if (v === "ok") return { verdict: "ok" };
    if (v === "corrigir" || v === "fix") {
      const answer = String(j.resposta || j.answer || "").trim();
      return answer ? { verdict: "corrigir", answer } : null;
    }
  } catch { /* JSON inválido: ignora o revisor */ }
  return null;
}

export async function reviewDraft({ question, draft, sources = [], ask, timeoutMs = 4000, onReject = null }) {
  const t0 = Date.now();
  const done = (answer, verdict) => ({ answer, verdict, ms: Date.now() - t0 });
  if (typeof ask !== "function" || !String(draft || "").trim()) return done(draft, "sem_revisao");
  const evidence = (sources || []).slice(0, 3).map((s, i) =>
    `[FONTE ${i + 1}] ${String(s.title || "").trim()}\n${String(s.content || s.snippet || "").replace(/\s+/g, " ").trim().slice(0, 1200)}`).join("\n\n");
  const messages = [
    { role: "system", content: REVIEW_SYSTEM },
    { role: "user", content: `PERGUNTA:\n${String(question || "").slice(0, 600)}\n\nRASCUNHO DO ISAAC:\n${String(draft).slice(0, 1500)}\n\nTRECHOS DAS FONTES:\n${evidence || "(nenhum)"}` }
  ];
  let timer;
  const late = new Promise(res => { timer = setTimeout(() => res("__timeout__"), timeoutMs); });
  let out;
  try { out = await Promise.race([ask({ messages, temperature: 0, maxTokens: 400, timeoutMs }), late]); }
  catch { out = null; }
  finally { clearTimeout(timer); }
  if (out === "__timeout__") return done(draft, "demorou");
  const r = parseReview(out);
  if (!r) return done(draft, "indisponivel");
  if (r.verdict === "ok") return done(draft, "aprovado");
  // O Groq só aponta o erro. Quem escreve a resposta nova é o Isaac (onReject, a partir das fontes dele).
  // Sem onReject, mantém o comportamento antigo de usar o texto do revisor.
  if (typeof onReject === "function") {
    let alt = "";
    try { alt = String(await onReject(r.answer) || "").trim(); } catch { alt = ""; }
    if (alt.length >= 25 && !NON_ANSWER.test(alt) && alt !== String(draft).trim()) return done(alt, "corrigido_pelo_isaac");
    return done(draft, "reprovado_sem_alternativa");
  }
  if (r.answer.length >= 25 && !NON_ANSWER.test(r.answer)) return done(r.answer, "corrigido");
  return done(draft, "indisponivel");
}
