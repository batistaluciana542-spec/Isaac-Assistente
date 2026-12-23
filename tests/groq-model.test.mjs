import test from "node:test";
import assert from "node:assert/strict";
import { groqModel, groqTune, DEFAULT_GROQ_MODEL } from "../groq-model.js";

test("modelo padrão do Groq não é o llama-3.3 desligado", () => {
  delete process.env.GROQ_MODEL;
  assert.equal(groqModel(), DEFAULT_GROQ_MODEL);
  assert.notEqual(DEFAULT_GROQ_MODEL, "llama-3.3-70b-versatile");
});
test("GROQ_MODEL do ambiente tem prioridade", () => {
  process.env.GROQ_MODEL = "qwen/qwen3.6-27b";
  assert.equal(groqModel(), "qwen/qwen3.6-27b");
  const b = groqTune({ messages: [], max_tokens: 350 });
  assert.equal(b.model, "qwen/qwen3.6-27b");
  assert.equal(b.reasoning_effort, undefined);
  delete process.env.GROQ_MODEL;
});
test("gpt-oss recebe raciocínio baixo e folga de tokens", () => {
  const b = groqTune({ messages: [], max_tokens: 350 });
  assert.equal(b.reasoning_effort, "low");
  assert.equal(b.include_reasoning, false);
  assert.ok(b.max_tokens >= 700);
});
