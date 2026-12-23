// Modelo padrão do Groq. O llama-3.3-70b-versatile foi desligado pelo Groq em 16/08/2026 (erro 404);
// a troca recomendada é o openai/gpt-oss-120b. GROQ_MODEL no Render continua mandando.
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
export function groqModel() { return String(process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL).trim(); }
// Modelos gpt-oss "pensam" antes de responder; com raciocínio baixo e folga de tokens a resposta não fica vazia.
export function groqTune(body) {
  const b = { ...body, model: body.model || groqModel() };
  if (/gpt-oss/i.test(b.model)) {
    b.reasoning_effort = "low";
    b.include_reasoning = false;
    const t = Number(b.max_tokens) || 600;
    b.max_tokens = Math.max(t * 2, 800);
  }
  return b;
}
