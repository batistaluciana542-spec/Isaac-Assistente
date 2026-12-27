import test from "node:test";
import assert from "node:assert/strict";
import { parseWeatherRequest, answerWeather } from "../weather.js";

test("entende pedidos de clima", () => {
  assert.equal(parseWeatherRequest("Clima em Fortaleza").city, "fortaleza");
  assert.equal(parseWeatherRequest("Como está o tempo em São Paulo?").city, "sao paulo");
  assert.equal(parseWeatherRequest("vai chover amanhã em Recife").tomorrow, true);
  assert.equal(parseWeatherRequest("previsão do tempo para Belo Horizonte hoje").city, "belo horizonte");
  assert.equal(parseWeatherRequest("está calor em Manaus?").city, "manaus");
  assert.equal(parseWeatherRequest("clima").ask, true);
});
test("não confunde com outras perguntas", () => {
  for (const q of ["Quanto tempo leva para ir de carro?", "o tempo passa rápido", "bom dia", "quem foi Santos Dumont?", "tempo de cozimento do arroz", "quanto está o dólar"]) assert.equal(parseWeatherRequest(q), null, q);
});
const fakeFetch = async url => ({
  ok: true,
  json: async () => url.includes("geocoding")
    ? { results: [{ name: "Fortaleza", admin1: "Ceará", country: "Brasil", latitude: -3.7, longitude: -38.5 }] }
    : { current: { temperature_2m: 29.6, apparent_temperature: 33, relative_humidity_2m: 70, weather_code: 2, wind_speed_10m: 18 },
        daily: { weather_code: [2, 61, 3], temperature_2m_max: [31, 30, 30], temperature_2m_min: [25, 24, 24], precipitation_probability_max: [10, 60, 20] } }
});
test("monta a resposta com a previsão", async () => {
  const r = await answerWeather({ city: "fortaleza" }, { fetchFn: fakeFetch });
  assert.equal(r.ok, true);
  assert.match(r.answer, /Agora em Fortaleza, Ceará:\*\* 30°C/);
  assert.match(r.answer, /Amanhã:\*\* chuva fraca, mínima 24°C e máxima 30°C, chance de chuva 60%/);
  const t = await answerWeather({ city: "fortaleza", tomorrow: true }, { fetchFn: fakeFetch });
  assert.match(t.answer, /^\*\*Amanhã em Fortaleza/);
});
test("cidade não encontrada e falha de rede", async () => {
  const nf = await answerWeather({ city: "xyzxyz" }, { fetchFn: async () => ({ ok: true, json: async () => ({}) }) });
  assert.match(nf.answer, /Não encontrei a cidade/);
  const bad = await answerWeather({ city: "x" }, { fetchFn: async () => { throw new Error("fora"); } });
  assert.match(bad.answer, /Não consegui buscar/);
  assert.match((await answerWeather({ ask: true })).answer, /De qual cidade/);
});
