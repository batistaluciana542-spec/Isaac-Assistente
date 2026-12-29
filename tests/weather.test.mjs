import test from "node:test";
import assert from "node:assert/strict";
import { parseWeatherRequest, answerWeather } from "../weather.js";

test("entende pedidos de clima", () => {
  assert.equal(parseWeatherRequest("Clima em Fortaleza").city, "fortaleza");
  assert.equal(parseWeatherRequest("Como está o tempo em São Paulo?").city, "sao paulo");
  assert.equal(parseWeatherRequest("vai chover amanhã em Recife").tomorrow, true);
  assert.equal(parseWeatherRequest("previsão do tempo para Belo Horizonte hoje").city, "belo horizonte");
  assert.equal(parseWeatherRequest("está calor em Manaus?").city, "manaus");
  assert.equal(parseWeatherRequest("clima").here, true);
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

import { validGeo } from "../weather.js";
test("clima sem cidade usa a localização do aparelho", async () => {
  assert.equal(parseWeatherRequest("Como está o tempo aqui?").here, true);
  assert.equal(parseWeatherRequest("vai chover hoje?").here, true);
  assert.equal(parseWeatherRequest("clima").here, true);
  assert.equal(parseWeatherRequest("quanto tempo leva daqui até lá"), null);
  assert.deepEqual(validGeo({ lat: -3.7319, lon: -38.5267 }), { lat: -3.73, lon: -38.53 });
  assert.equal(validGeo({ lat: 999, lon: 0 }), null);
  assert.equal(validGeo(undefined), null);
  const f = async url => ({ ok: true, json: async () => url.includes("bigdatacloud") ? { city: "Fortaleza", principalSubdivision: "Ceará", countryName: "Brasil" } : { current: { temperature_2m: 30, apparent_temperature: 33, relative_humidity_2m: 70, weather_code: 0, wind_speed_10m: 10 }, daily: { weather_code: [0, 0, 0], temperature_2m_max: [31, 31, 31], temperature_2m_min: [25, 25, 25], precipitation_probability_max: [0, 0, 0] } } });
  const r = await answerWeather({ here: true }, { geo: { lat: -3.73, lon: -38.52 }, fetchFn: f });
  assert.match(r.answer, /Agora em Fortaleza, Ceará/);
  assert.match(r.answer, /não fica guardada/);
  const semGeo = await answerWeather({ here: true }, { fetchFn: f });
  assert.match(semGeo.answer, /Permita a localização/);
});

test("resumo do cartão: temperatura, condição e lugar, com cache", async () => {
  const { miniWeather } = await import("../weather.js");
  let calls = 0;
  const f = async url => { calls++; return url.includes("bigdatacloud")
    ? { ok: true, json: async () => ({ city: "Fortaleza", principalSubdivision: "Ceará", countryName: "Brasil" }) }
    : fakeFetch(url); };
  const a = await miniWeather({ lat: -3.7312, lon: -38.5271 }, { fetchFn: f });
  assert.deepEqual(a, { ok: true, temp: 30, code: 2, text: "parcialmente nublado", place: "Fortaleza" });
  const n = calls;
  await miniWeather({ lat: -3.7312, lon: -38.5271 }, { fetchFn: f });
  assert.equal(calls, n, "segunda chamada vem do cache");
  assert.equal((await miniWeather({ lat: 999, lon: 0 }, { fetchFn: f })).error, "geo");
});
