// Clima do Isaac: previsão do tempo por cidade, com o Open-Meteo (gratuito, sem chave).
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const CODES = {
  0: "céu limpo", 1: "quase sem nuvens", 2: "parcialmente nublado", 3: "nublado", 45: "neblina", 48: "neblina",
  51: "garoa fraca", 53: "garoa", 55: "garoa forte", 61: "chuva fraca", 63: "chuva", 65: "chuva forte",
  66: "chuva congelante", 67: "chuva congelante forte", 71: "neve fraca", 73: "neve", 75: "neve forte",
  80: "pancadas de chuva fracas", 81: "pancadas de chuva", 82: "pancadas de chuva fortes", 95: "tempestade", 96: "tempestade com granizo", 99: "tempestade com granizo forte"
};
export const weatherText = code => CODES[code] || "tempo instável";

const CITY = "([a-z0-9][a-z0-9 .'-]{1,40}?)";
export function parseWeatherRequest(input) {
  const n = norm(input).replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (!n || n.length > 90) return null;
  // Sem cidade ("clima", "como está o tempo aqui", "vai chover hoje?"): vale a localização do aparelho, se a pessoa permitiu.
  const tomorrowAll = /\bamanha\b/.test(n);
  const HERE = "(?: (?:aqui|por aqui|onde estou|na minha cidade|em minha cidade|perto de mim|na minha regiao))?(?: de hoje| hoje| agora| atual| amanha)?";
  if (new RegExp(`^(?:me (?:diz|diga|fala|mostra) )?(?:qual (?:e )?)?(?:como (?:esta|ta) )?(?:a |o )?(?:previsao do tempo|previsao|clima|tempo|temperatura)${HERE}$`).test(n)
    || new RegExp(`^(?:vai|ira) chover(?: hoje| amanha)?${HERE}$`).test(n)
    || new RegExp(`^(?:esta|ta|vai estar|vai fazer) (?:calor|frio|quente|friozinho)${HERE}$`).test(n)
    || new RegExp(`^(?:quantos graus|que temperatura) (?:esta fazendo|faz|esta)${HERE}$`).test(n)) return { here: true, tomorrow: tomorrowAll };
  const m = n.match(new RegExp(`^(?:me (?:diz|diga|fala|mostra) )?(?:qual (?:e )?)?(?:como (?:esta|ta) )?(?:a |o )?(?:previsao do tempo|previsao|clima|tempo|temperatura)(?: de hoje| hoje| agora| atual)?(?: (?:em|de|para|pra|na|no|da|do) ${CITY})?(?: hoje| agora| amanha)?$`))
    || n.match(new RegExp(`^(?:vai|ira) chover(?: hoje| amanha)? (?:em|na|no|em) ${CITY}(?: hoje| amanha)?$`))
    || n.match(new RegExp(`^(?:esta|ta|vai estar|vai fazer) (?:calor|frio|quente|friozinho) (?:em|na|no) ${CITY}(?: hoje| agora| amanha)?$`))
    || n.match(new RegExp(`^(?:quantos graus|que temperatura) (?:esta fazendo|faz|esta) (?:em|na|no) ${CITY}$`));
  if (!m) return null;
  // "tempo de cozimento", "tempo para chegar"...: com a palavra "tempo" só vale "em/na/no" + cidade
  if (/^(?:me (?:diz|diga|fala|mostra) )?(?:qual (?:e )?)?(?:como (?:esta|ta) )?(?:a |o )?tempo (?:de|para|pra|da|do) /.test(n)) return null;
  const city = (m[1] || "").replace(/\b(hoje|agora|amanha)$/, "").trim();
  if (!city || /^(minha|sua|nossa|ele|ela|isso|voce|mim|geral|aqui)\b/.test(city)) return { here: true, tomorrow: tomorrowAll };
  return { city, tomorrow: /amanha/.test(n) };
}

async function getJson(fetchFn, url) {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

// Nome do lugar a partir das coordenadas (BigDataCloud, sem chave). Se falhar, usa um nome genérico.
async function placeFromCoords(fetchFn, lat, lon) {
  try {
    const g = await getJson(fetchFn, `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=pt`);
    const name = g?.city || g?.locality || g?.principalSubdivision || "";
    return { name: name || "sua localização", admin1: name ? (g?.principalSubdivision && g.principalSubdivision !== name ? g.principalSubdivision : "") : "", country: g?.countryName || "", latitude: lat, longitude: lon };
  } catch { return { name: "sua localização", admin1: "", country: "", latitude: lat, longitude: lon }; }
}
export function validGeo(geo) {
  const lat = Number(geo?.lat), lon = Number(geo?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 }; // ~1 km: não guardamos a posição exata
}

export async function fetchWeather(cityOrGeo, { fetchFn = fetch } = {}) {
  let place;
  if (typeof cityOrGeo === "object" && cityOrGeo) {
    place = await placeFromCoords(fetchFn, cityOrGeo.lat, cityOrGeo.lon);
  } else {
    const g = await getJson(fetchFn, `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityOrGeo)}&count=1&language=pt&format=json`);
    place = g?.results?.[0];
    if (!place) return { ok: false, notFound: true };
  }
  const f = await getJson(fetchFn, `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`);
  if (!f?.current || !f?.daily) return { ok: false };
  return { ok: true, place: { name: place.name, region: place.admin1 || "", country: place.country || "" }, current: f.current, daily: f.daily };
}

const r0 = v => Math.round(Number(v));
export async function answerWeather(req, ctx = {}) {
  const geo = req.here ? validGeo(ctx.geo) : null;
  if (req.here && !geo) return { ok: false, answer: "Não consegui saber onde você está. Permita a localização do navegador para o Isaac, ou diga a cidade, por exemplo: “clima em Fortaleza”.", sources: [] };
  if (req.ask) return { ok: false, answer: "De qual cidade você quer saber o tempo? Por exemplo: “clima em Fortaleza”.", sources: [] };
  let w;
  try { w = await fetchWeather(geo || req.city, ctx); } catch { w = { ok: false }; }
  if (w.notFound) return { ok: false, answer: `Não encontrei a cidade “${req.city}”. Tente escrever o nome completo, por exemplo “clima em São Paulo”.`, sources: [] };
  if (!w.ok) return { ok: false, answer: "Não consegui buscar a previsão agora. Tente de novo em instantes.", sources: [] };
  const { place, current: c, daily: d } = w;
  const where = geo && place.name === "sua localização" ? "sua localização" : [place.name, place.region].filter(Boolean).join(", ");
  const day = i => `${weatherText(d.weather_code[i])}, mínima ${r0(d.temperature_2m_min[i])}°C e máxima ${r0(d.temperature_2m_max[i])}°C, chance de chuva ${r0(d.precipitation_probability_max[i] ?? 0)}%`;
  const lines = [];
  if (req.tomorrow) {
    lines.push(`**Amanhã em ${where}:** ${day(1)}.`);
  } else {
    lines.push(`**Agora em ${where}:** ${r0(c.temperature_2m)}°C (sensação de ${r0(c.apparent_temperature)}°C), ${weatherText(c.weather_code)}, umidade ${r0(c.relative_humidity_2m)}% e vento de ${r0(c.wind_speed_10m)} km/h.`);
    lines.push(`**Hoje:** ${day(0)}.`);
    lines.push(`**Amanhã:** ${day(1)}.`);
  }
  const src = { title: "Open-Meteo – previsão do tempo", url: "https://open-meteo.com" };
  return { ok: true, answer: lines.join("\n") + "\nFonte: Open-Meteo." + (geo ? " Usei sua localização aproximada só para esta consulta; ela não fica guardada." : ""), sources: [src] };
}

// Resumo curto para o cartão da tela inicial: temperatura, condição e nome do lugar. Cache de 10 min por ~1 km.
const miniCache = new Map();
export async function miniWeather(geoIn, { fetchFn = fetch, now = Date.now } = {}) {
  const geo = validGeo(geoIn);
  if (!geo) return { ok: false, error: "geo" };
  const key = geo.lat + "," + geo.lon;
  const hit = miniCache.get(key);
  if (hit && now() - hit.at < 10 * 60 * 1000) return hit.value;
  let w;
  try { w = await fetchWeather(geo, { fetchFn }); } catch { return { ok: false, error: "fetch" }; }
  if (!w?.ok) return { ok: false, error: "fetch" };
  const name = w.place.name === "sua localização" ? "" : w.place.name;
  const value = { ok: true, temp: Math.round(Number(w.current.temperature_2m)), code: Number(w.current.weather_code), text: weatherText(w.current.weather_code), place: name };
  if (miniCache.size > 300) miniCache.clear();
  miniCache.set(key, { at: now(), value });
  return value;
}
