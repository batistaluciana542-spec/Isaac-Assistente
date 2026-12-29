// Habilidades locais do Isaac: respondem na hora, sem internet e sem modelo de linguagem.
// Contas (porcentagem, raiz, potência, expressões), conversão de unidades e conversa básica.
// Cada função devolve { answer, kind } ou null quando a pergunta não é dela. Nunca chuta.

const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/* ---------- Formatação ---------- */
export function formatNumber(n) {
  if (!Number.isFinite(n)) return String(n);
  const abs = Math.abs(n);
  let s;
  if (Number.isInteger(n)) s = String(n);
  else if (abs >= 1e15 || (abs < 1e-6 && abs > 0)) s = n.toExponential(4);
  else s = String(Number(n.toFixed(abs >= 100 ? 2 : 4)));
  const [int, dec] = s.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, abs >= 10000 ? "." : "");
  return dec ? grouped + "," + dec : grouped;
}
const num = s => Number(String(s).replace(",", "."));

/* ---------- Contas ---------- */
// Avaliador seguro: números, + - * / ^ e parênteses. Nada de eval.
function evaluate(expr) {
  const t = expr.match(/\d+(?:\.\d+)?|[()+\-*/^]/g) || [];
  if (t.join("").length !== expr.replace(/\s+/g, "").length) throw new Error("símbolo inválido");
  let i = 0;
  const peek = () => t[i];
  function primary() {
    const x = t[i++];
    if (x === "(") { const v = add(); if (t[i++] !== ")") throw new Error("parênteses"); return v; }
    if (x !== undefined && /^\d/.test(x)) return Number(x);
    throw new Error("inválido");
  }
  function unary() { if (peek() === "-") { i++; return -unary(); } if (peek() === "+") { i++; return unary(); } return primary(); }
  function power() { const b = unary(); if (peek() === "^") { i++; return Math.pow(b, power()); } return b; }
  function mul() {
    let v = power();
    while (peek() === "*" || peek() === "/") {
      const op = t[i++], b = power();
      if (op === "/") { if (b === 0) throw new Error("divisão por zero"); v /= b; } else v *= b;
    }
    return v;
  }
  function add() {
    let v = mul();
    while (peek() === "+" || peek() === "-") { const op = t[i++], b = mul(); v = op === "+" ? v + b : v - b; }
    return v;
  }
  const v = add();
  if (i !== t.length) throw new Error("incompleto");
  if (!Number.isFinite(v)) throw new Error("resultado inválido");
  return v;
}

const MATH_CUE = /^(?:(?:quanto|qual)\s+(?:e|eh|da|vale|fica|sera|resulta)\s+(?:o\s+resultado\s+d[eao]\s+)?|(?:calcule|calcula|calcular|resolva|resolve|me\s+diga\s+quanto\s+e|resultado\s+d[eao])\s+|quanto\s+)/;

export function solveMath(text) {
  let q = norm(text).replace(/[?!]+/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (!q || /\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}/.test(q)) return null;
  const decimal = q.replace(/(\d),(\d)/g, "$1.$2");

  // Porcentagem sozinha: "15% de 200", "quanto é 20 por cento de 150" (a mensagem inteira, senão é uma conta maior)
  const semCue = decimal.replace(MATH_CUE, "").trim();
  let m = semCue.match(/^(\d+(?:\.\d+)?)\s*(?:%|por\s*cento)\s*d[eo]s?\s*(\d+(?:\.\d+)?)$/);
  if (m) {
    const p = Number(m[1]), base = Number(m[2]);
    return { answer: `${formatNumber(p)}% de ${formatNumber(base)} é ${formatNumber(p * base / 100)}.`, kind: "porcentagem" };
  }
  // Raiz quadrada / cúbica
  m = decimal.match(/raiz\s+(quadrada|cubica)\s+d[eoa]s?\s*(\d+(?:\.\d+)?)\s*$/);
  if (m) {
    const n = Number(m[2]);
    const cube = m[1] === "cubica";
    const r = cube ? Math.cbrt(n) : Math.sqrt(n);
    return { answer: `A raiz ${cube ? "cúbica" : "quadrada"} de ${formatNumber(n)} é ${formatNumber(r)}.`, kind: "raiz" };
  }
  // Potências: "5 ao quadrado", "2 ao cubo", "2 elevado a 10"
  m = decimal.match(/(?:^|\s)(\d+(?:\.\d+)?)\s+(?:ao\s+)?(quadrado|cubo)\s*$/);
  if (m) {
    const n = Number(m[1]), e = m[2] === "quadrado" ? 2 : 3;
    return { answer: `${formatNumber(n)} ao ${m[2]} é ${formatNumber(Math.pow(n, e))}.`, kind: "potencia" };
  }
  m = decimal.match(/(\d+(?:\.\d+)?)\s+elevado\s+(?:a|ao)\s+(?:potencia\s+)?(-?\d+(?:\.\d+)?)\s*$/);
  if (m) {
    const r = Math.pow(Number(m[1]), Number(m[2]));
    if (Number.isFinite(r)) return { answer: `${formatNumber(Number(m[1]))} elevado a ${formatNumber(Number(m[2]))} é ${formatNumber(r)}.`, kind: "potencia" };
  }

  // Expressão com várias operações ("7 vezes 8 mais 3", "(2+3)*4", "100 dividido por 4 menos 5")
  let expr = decimal
    .replace(MATH_CUE, "")
    .replace(/\b(multiplicado\s+por|vezes)\b/g, " * ")
    .replace(/\bdividido\s+(?:por|pelo)\b/g, " / ")
    .replace(/\bmais\b/g, " + ")
    .replace(/\bmenos\b/g, " - ")
    .replace(/\belevado\s+a(?:o)?\b/g, " ^ ")
    .replace(/(\d+(?:\.\d+)?)\s*(?:%|por\s*cento)\s*d[eo]s?\s*(\d+(?:\.\d+)?)/g, "($1 / 100 * $2)")
    .replace(/(\d+(?:\.\d+)?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*(?:%|por\s*cento)(?![\d\w])/g, "$1 $2 ($1 * $3 / 100)")
    .replace(/×/g, " * ").replace(/÷/g, " / ")
    .replace(/(\d)\s*x\s*(\d)/g, "$1 * $2")
    .replace(/\s+/g, " ").trim();
  if (!/^[\d\s.+\-*/^()]+$/.test(expr)) return null;
  if (!/\d\s*[)]?\s*[+\-*/^]\s*[(]?\s*\d/.test(expr)) return null; // precisa de ao menos uma operação entre números
  // Sem pista de conta, só aceita quando a mensagem inteira já é a expressão.
  const hasCue = MATH_CUE.test(decimal) || /^[\d\s.+\-*/^()]+$/.test(decimal) || /\b(vezes|mais|menos|dividido|multiplicado)\b/.test(decimal);
  if (!hasCue) return null;
  try {
    const v = evaluate(expr);
    return { answer: formatNumber(v), kind: "conta" };
  } catch { return null; }
}

/* ---------- Conversão de unidades ---------- */
// fator = quanto vale 1 unidade na unidade-base da grandeza
const UNITS = {};
const def = (dim, list) => { for (const [names, factor] of list) for (const n of names.split("|")) UNITS[n] = { dim, factor, label: names.split("|")[0] }; };
def("comprimento", [
  ["km|quilometro|quilometros|quilometros", 1000], ["m|metro|metros", 1], ["cm|centimetro|centimetros", 0.01], ["mm|milimetro|milimetros", 0.001],
  ["milha|milhas|mi", 1609.344], ["jarda|jardas|yd", 0.9144], ["pe|pes|ft", 0.3048], ["polegada|polegadas|in", 0.0254],
]);
def("massa", [
  ["kg|quilo|quilos|quilograma|quilogramas", 1], ["g|grama|gramas", 0.001], ["mg|miligrama|miligramas", 0.000001],
  ["lb|libra|libras", 0.45359237], ["oz|onca|oncas", 0.028349523125], ["tonelada|toneladas|t", 1000],
]);
def("volume", [["l|litro|litros", 1], ["ml|mililitro|mililitros", 0.001], ["galao|galoes", 3.785411784]]);
def("volume", [["xicara|xicaras", 0.24], ["csopa", 0.015], ["ccha", 0.005]]);
def("velocidade", [["kmh", 1 / 3.6], ["mph", 0.44704], ["ms", 1], ["nos|no", 0.514444]]);
def("tempo", [
  ["s|segundo|segundos", 1], ["min|minuto|minutos", 60], ["h|hora|horas", 3600], ["dia|dias", 86400], ["semana|semanas", 604800],
]);
const PRETTY = {
  km: ["quilômetro", "quilômetros"], m: ["metro", "metros"], cm: ["centímetro", "centímetros"], mm: ["milímetro", "milímetros"],
  milha: ["milha", "milhas"], mi: ["milha", "milhas"], milhas: ["milha", "milhas"], jarda: ["jarda", "jardas"], jardas: ["jarda", "jardas"], yd: ["jarda", "jardas"],
  pe: ["pé", "pés"], pes: ["pé", "pés"], ft: ["pé", "pés"], polegada: ["polegada", "polegadas"], polegadas: ["polegada", "polegadas"], in: ["polegada", "polegadas"],
  kg: ["quilo", "quilos"], quilo: ["quilo", "quilos"], quilos: ["quilo", "quilos"], quilograma: ["quilo", "quilos"], quilogramas: ["quilo", "quilos"],
  g: ["grama", "gramas"], grama: ["grama", "gramas"], gramas: ["grama", "gramas"], mg: ["miligrama", "miligramas"],
  lb: ["libra", "libras"], libra: ["libra", "libras"], libras: ["libra", "libras"], oz: ["onça", "onças"], onca: ["onça", "onças"], oncas: ["onça", "onças"],
  tonelada: ["tonelada", "toneladas"], toneladas: ["tonelada", "toneladas"], t: ["tonelada", "toneladas"],
  l: ["litro", "litros"], litro: ["litro", "litros"], litros: ["litro", "litros"], ml: ["mililitro", "mililitros"], mililitro: ["mililitro", "mililitros"], mililitros: ["mililitro", "mililitros"],
  galao: ["galão", "galões"], galoes: ["galão", "galões"],
  xicara: ["xícara", "xícaras"], xicaras: ["xícara", "xícaras"], csopa: ["colher de sopa", "colheres de sopa"], ccha: ["colher de chá", "colheres de chá"],
  kmh: ["km/h", "km/h"], mph: ["milha por hora", "milhas por hora"], ms: ["m/s", "m/s"],
  s: ["segundo", "segundos"], segundo: ["segundo", "segundos"], segundos: ["segundo", "segundos"], min: ["minuto", "minutos"], minuto: ["minuto", "minutos"], minutos: ["minuto", "minutos"],
  h: ["hora", "horas"], hora: ["hora", "horas"], horas: ["hora", "horas"], dia: ["dia", "dias"], dias: ["dia", "dias"], semana: ["semana", "semanas"], semanas: ["semana", "semanas"],
};
const TEMP = { c: "C", celsius: "C", f: "F", fahrenheit: "F", k: "K", kelvin: "K" };
const TEMP_NAME = { C: "°C", F: "°F", K: "K" };
const pretty = (u, value) => { const p = PRETTY[u]; if (!p) return u; return Math.abs(value) === 1 ? p[0] : p[1]; };

export function convertUnits(text) {
  const q = norm(text).replace(/[?!]+/g, " ").replace(/(\d),(\d)/g, "$1.$2").replace(/°|º/g, "").replace(/\bgraus?\b/g, "")
    .replace(/\bcolher(?:es)?\s+de\s+sopa\b/g, "csopa").replace(/\bcolher(?:es)?\s+de\s+cha\b/g, "ccha")
    .replace(/\bkm\s*\/\s*h\b|\bquilometros?\s+por\s+hora\b/g, "kmh").replace(/\bmilhas?\s+por\s+hora\b/g, "mph").replace(/\bm\s*\/\s*s\b|\bmetros?\s+por\s+segundo\b/g, "ms")
    .replace(/\s+/g, " ").trim();
  // "em/para": "10 milhas em km". Pergunta pelo destino: "quantos km são 10 milhas", "quantos ml tem 1 xícara".
  let m = q.match(/(-?\d+(?:\.\d+)?)\s*([a-z]+)\s+(?:em|para|pra|to|na|no)\s+([a-z]+)\b/);
  let value, from, to;
  if (m) { value = Number(m[1]); from = m[2]; to = m[3]; }
  else {
    m = q.match(/^(?:quantos?|quantas?)\s+([a-z]+)\s+(?:sao|tem|vale|valem|da|dao|equivale|equivalem|ha)\s+(?:em\s+)?(-?\d+(?:\.\d+)?)\s*([a-z]+)\b/);
    if (!m) return null;
    to = m[1]; value = Number(m[2]); from = m[3];
  }
  // Temperatura
  if (TEMP[from] && TEMP[to]) {
    const a = TEMP[from], b = TEMP[to];
    const c = a === "C" ? value : a === "F" ? (value - 32) * 5 / 9 : value - 273.15;
    const r = b === "C" ? c : b === "F" ? c * 9 / 5 + 32 : c + 273.15;
    return { answer: `${formatNumber(value)} ${TEMP_NAME[a]} equivalem a ${formatNumber(Number(r.toFixed(2)))} ${TEMP_NAME[b]}.`, kind: "conversao" };
  }
  const u1 = UNITS[from], u2 = UNITS[to];
  if (!u1 || !u2) return null; // não conhece uma das unidades: não chuta
  if (u1.dim !== u2.dim) return { answer: `Não dá para converter ${pretty(from, 2)} em ${pretty(to, 2)}: são grandezas diferentes (${u1.dim} e ${u2.dim}).`, kind: "conversao" };
  const r = value * u1.factor / u2.factor;
  const shown = Math.abs(r) >= 1000 ? Number(r.toFixed(2)) : Number(r.toPrecision(6));
  return { answer: `${formatNumber(value)} ${pretty(from, value)} ${Math.abs(value) === 1 ? "equivale" : "equivalem"} a ${formatNumber(shown)} ${pretty(to, shown)}.`, kind: "conversao" };
}

/* ---------- Contas do dia a dia (desconto, gorjeta, média, divisão, frações) ---------- */
const money = v => formatNumber(Number(v.toFixed(2)));
const NUM = "(\\d+(?:\\.\\d+)?)";
export function solveEveryday(text) {
  const q = norm(text).replace(/[?!]+/g, " ").replace(/(\d),(\d)/g, "$1.$2").replace(/r\$\s*/g, "").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (!q || /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}/.test(q)) return null;
  const pct = "(?:%|por\\s*cento)";
  let m;
  // "30 é quantos % de 120", "qual a porcentagem de 30 em 120", "30 representa quantos por cento de 120"
  m = q.match(new RegExp(`^(?:quanto\\s+e\\s+)?${NUM}\\s+(?:e|eh|representa|equivale a)\\s+quantos?\\s*${pct}\\s+d[eo]s?\\s+${NUM}$`))
    || q.match(new RegExp(`^(?:qual\\s+(?:e\\s+)?a\\s+)?porcentagem\\s+d[eo]s?\\s+${NUM}\\s+(?:em|de|sobre)\\s+${NUM}$`));
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (b === 0) return null;
    return { answer: `${formatNumber(a)} é ${formatNumber(Number((a / b * 100).toFixed(2)))}% de ${formatNumber(b)}.`, kind: "porcentagem" };
  }
  // Desconto: "200 com 15% de desconto", "15% de desconto em 200", "descontar 15% de 200"
  m = q.match(new RegExp(`^(?:quanto\\s+(?:fica|fica\\s+o|e)\\s+)?${NUM}\\s+com\\s+${NUM}\\s*${pct}\\s+de\\s+(desconto|acrescimo|aumento|gorjeta)$`))
    || q.match(new RegExp(`^(?:quanto\\s+(?:fica|e)\\s+)?${NUM}\\s*${pct}\\s+de\\s+(desconto|acrescimo|aumento|gorjeta)\\s+(?:em|de|sobre|para)\\s+${NUM}$`));
  if (m) {
    const first = q.match(new RegExp(`^(?:quanto\\s+(?:fica|fica\\s+o|e)\\s+)?${NUM}\\s+com`));
    const base = first ? Number(m[1]) : Number(m[3]), p = first ? Number(m[2]) : Number(m[1]), kind = first ? m[3] : m[2];
    return everydayPct(base, p, kind);
  }
  m = q.match(new RegExp(`^(descontar|desconta|diminuir|diminui|reduzir|reduz|tirar|tira|aumentar|aumenta|acrescentar|acrescenta|somar|soma)\\s+${NUM}\\s*${pct}\\s+(?:de|em|do|no|ao)\\s+${NUM}$`));
  if (m) {
    const down = /^(desc|dimin|reduz|tir)/.test(m[1]);
    return everydayPct(Number(m[3]), Number(m[2]), down ? "desconto" : "acrescimo");
  }
  // Gorjeta: "gorjeta de 10% em 85,50", "10% de gorjeta em 85,50"
  m = q.match(new RegExp(`^(?:quanto\\s+(?:e|fica)\\s+(?:a\\s+)?)?(?:gorjeta\\s+de\\s+${NUM}\\s*${pct}|${NUM}\\s*${pct}\\s+de\\s+gorjeta)\\s+(?:em|de|sobre|para|na)\\s+${NUM}$`));
  if (m) return everydayPct(Number(m[3]), Number(m[1] ?? m[2]), "gorjeta");
  // Média: "média de 7, 8 e 9"
  m = q.match(/^(?:qual\s+(?:e\s+)?a\s+|calcul\w+\s+a\s+)?media\s+(?:de|entre|dos|das)?\s*((?:\d+(?:\.\d+)?(?:\s*(?:,|;|e|ou|\s)\s*)?)+)$/);
  if (m) {
    const nums = (m[1].match(/\d+(?:\.\d+)?/g) || []).map(Number);
    if (nums.length >= 2) return { answer: `A média de ${nums.map(formatNumber).join(", ").replace(/, ([^,]*)$/, " e $1")} é ${formatNumber(Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4)))}.`, kind: "conta" };
  }
  // Dividir a conta: "dividir 100 por 3 pessoas", "100 dividido entre 3"
  m = q.match(new RegExp(`^(?:dividir|divide|racha|rachar)\\s+${NUM}\\s+(?:por|entre|com)\\s+(\\d+)(?:\\s+(?:pessoas|amigos|partes))?$`))
    || q.match(new RegExp(`^${NUM}\\s+dividido\\s+entre\\s+(\\d+)(?:\\s+(?:pessoas|amigos|partes))?$`));
  if (m) {
    const total = Number(m[1]), n = Number(m[2]);
    if (n >= 1) return { answer: `Dividindo ${formatNumber(total)} por ${n}, cada um fica com ${money(total / n)}.`, kind: "conta" };
  }
  // Frações: "1/3 de 90", "metade de 80", "um terço de 90", "dobro de 7", "triplo de 7"
  m = q.match(new RegExp(`^(?:quanto\\s+(?:e|vale)\\s+)?(\\d+)\\s*\\/\\s*(\\d+)\\s+d[eoa]s?\\s+${NUM}$`));
  if (m && Number(m[2]) !== 0) {
    const r = Number(m[1]) / Number(m[2]) * Number(m[3]);
    return { answer: `${m[1]}/${m[2]} de ${formatNumber(Number(m[3]))} é ${formatNumber(Number(r.toFixed(4)))}.`, kind: "conta" };
  }
  m = q.match(new RegExp(`^(?:quanto\\s+(?:e|vale)\\s+)?(?:(?:o|a)\\s+)?(?:(um|uma|dois|duas|tres)\\s+)?(metade|terco|tercos|quarto|quartos|quinto|quintos|decimo|decimos|dobro|triplo|quadruplo)\\s+d[eoa]s?\\s+${NUM}$`));
  if (m) {
    const wordN = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3 }[m[1]] || 1;
    const part = { metade: 1 / 2, terco: 1 / 3, tercos: 1 / 3, quarto: 1 / 4, quartos: 1 / 4, quinto: 1 / 5, quintos: 1 / 5, decimo: 1 / 10, decimos: 1 / 10, dobro: 2, triplo: 3, quadruplo: 4 }[m[2]];
    const mult = /^(dobro|triplo|quadruplo)$/.test(m[2]) ? 1 : wordN;
    const base = Number(m[3]);
    const nome = { metade: "A metade", terco: "Um terço", tercos: `${wordN === 1 ? "Um" : wordN === 2 ? "Dois" : "Três"} terços`, quarto: "Um quarto", quartos: `${wordN === 1 ? "Um" : wordN === 2 ? "Dois" : "Três"} quartos`, quinto: "Um quinto", quintos: `${wordN === 1 ? "Um" : wordN === 2 ? "Dois" : "Três"} quintos`, decimo: "Um décimo", decimos: `${wordN === 1 ? "Um" : wordN === 2 ? "Dois" : "Três"} décimos`, dobro: "O dobro", triplo: "O triplo", quadruplo: "O quádruplo" }[m[2]];
    return { answer: `${nome} de ${formatNumber(base)} ${wordN > 1 && mult === wordN ? "são" : "é"} ${formatNumber(Number((base * part * mult).toFixed(4)))}.`, kind: "conta" };
  }
  return null;
}
function everydayPct(base, p, kind) {
  const delta = base * p / 100;
  const sinal = kind === "desconto";
  const total = sinal ? base - delta : base + delta;
  const nome = kind === "gorjeta" ? "A gorjeta de" : sinal ? "O desconto de" : "O acréscimo de";
  const fim = kind === "gorjeta" ? `é ${money(delta)}; o total com gorjeta fica ${money(total)}` : `é ${money(delta)}; o valor final fica ${money(total)}`;
  return { answer: `${nome} ${formatNumber(p)}% sobre ${formatNumber(base)} ${fim}.`, kind: "porcentagem" };
}

/* ---------- Conversa básica ---------- */
const JOKES = [
  "Por que o computador foi ao médico? Porque estava com vírus.",
  "O que o zero disse para o oito? Belo cinto!",
  "Por que o livro de matemática ficou triste? Porque tinha muitos problemas.",
  "Qual é o animal mais antigo? A zebra, porque está em preto e branco.",
  "Por que o programador nunca passa fome? Porque sempre tem um byte para comer.",
  "O que a impressora falou para a outra? Essa folha é sua ou é impressão minha?",
];

export function smallTalk(text, opts = {}) {
  const full = norm(text).replace(/[!?.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  const n = full.replace(/\bisaac\b/g, "").replace(/\s+/g, " ").trim();
  if (!n) return null;
  if (/^(muito )?(obrigad[oa]|obg|brigad[oa]|valeu|vlw|agradeco)( muito| demais| mesmo)?$/.test(n))
    return { answer: "De nada! Se precisar de mais alguma coisa, é só falar.", kind: "agradecimento" };
  if (/^(tchau|ate (logo|mais|amanha|breve)|flw|falou|adeus|ate)$/.test(n))
    return { answer: "Até mais! Quando quiser, é só me chamar.", kind: "despedida" };
  if (/^(tudo bem|tudo bom|como (voce )?(esta|vai|anda)|e ai tudo bem|como vai voce|tudo certo)( com voce| voce)?$/.test(n))
    return { answer: "Tudo bem por aqui, obrigado por perguntar! E você, como está?", kind: "conversa" };
  if (/^(qual (e )?(o )?(seu )?nome|como (voce )?(se chama|te chamas)|voce se chama como|como e (o )?seu nome|seu nome)$/.test(n))
    return { answer: "Meu nome é Isaac.", kind: "identidade" };
  // Só vale quando a pergunta é sobre o próprio Isaac ("quem te criou", "quem criou você"), não "quem criou o Python".
  const VERBO = "(?:criou|desenvolveu|fez|programou|montou|inventou|construiu)";
  if (new RegExp("\\bquem (?:te|lhe) " + VERBO + "\\b").test(full) || new RegExp("\\bquem " + VERBO + " (?:voce|vc|o isaac)\\b").test(full)
    || /\bquem (e|eh) (o )?(seu )?(criador|dono|desenvolvedor|programador)\b/.test(full) || /\bquem (e|eh) (o )?(criador|dono|desenvolvedor|programador) (de )?(voce|vc|do isaac)\b/.test(full))
    return { answer: "Eu sou o Isaac, desenvolvido por Anthony.", kind: "identidade" };
  if (/\bo que (voce )?(sabe|pode|consegue|faz) fazer\b|\bcomo (voce )?(pode|consegue) (me )?ajudar\b|\bpara que (voce|vc|o isaac|isaac) serve\b|\bquais (sao )?(as )?(suas )?(funcoes|habilidades|capacidades)\b|^(me )?ajuda$|^o que voce faz$/.test(n))
    return {
      answer: "Eu faço contas e conversões de unidades, respondo perguntas pesquisando na web e mostrando as fontes, lembro de fatos que você me conta, ajudo com compromissos, tarefas e lembretes, ligo timer e cronômetro, mostro notícias, cotações e o clima, e converso por texto ou por voz. No modo Pro, eu sempre pesquiso antes de responder.",
      kind: "capacidades",
    };
  if (/\b(conta|conte|me conta|me conte|diga|fale|manda|mande)\b.*\bpiada\b|^(uma )?piada$/.test(n)) {
    const i = Number.isInteger(opts.seed) ? opts.seed : Math.floor(Date.now() / 1000);
    return { answer: JOKES[i % JOKES.length], kind: "piada" };
  }
  // Saudações informais ("opa isaac bão?", "e aí", "salve", "fala"): resposta curta e simpática.
  // Vale com ou sem modelo de linguagem e nos dois modos (Rápido/Pro): cumprimento não precisa de pesquisa.
  if (/^(o+i+e*|o+la+|o+pa+|e+ai+|e+ae+|i+ae+|salve+|fala+|fala ai|fala ae|hey+|hello+|oxe)( tudo (bem|bom|certo|joia|beleza|tranquilo|bao))?( bao| bom| beleza| blz| firmeza| suave| de boa| tranquilo| joia| tudo| tudo bem)?( ai| ae)?$/.test(n))
    return { answer: "Opa! Tudo bão por aqui. E você, como está? Em que posso ajudar?", kind: "conversa" };
  { const g = n.match(/^(bom dia|boa tarde|boa noite)(?: pra voce| para voce| a todos)?$/);
    if (g) { const w = g[1].charAt(0).toUpperCase() + g[1].slice(1); return { answer: `${w}! Como posso ajudar?`, kind: "conversa" }; } }
  // Conversa simples: só quando não há modelo de linguagem (ele responde melhor, com o histórico).
  if (!opts.llm) {
    let m = n.match(/^(?:eu )?(?:to|estou|ando|me sinto|fiquei) (?:muito |meio |um pouco |bem |bastante )?(triste|cansad[oa]|mal|chatead[oa]|ansios[oa]|estressad[oa]|com sono|entediad[oa]|sem nada pra fazer|feliz|animad[oa]|bem|otimo|otima)(?: hoje| agora)?$/);
    if (m) {
      const w = m[1];
      if (/^(feliz|animad|bem$|otimo|otima)/.test(w)) return { answer: "Que bom ouvir isso! Aconteceu alguma coisa boa hoje?", kind: "conversa" };
      if (/^(entediad|sem nada)/.test(w)) return { answer: "Posso ajudar com isso: quer bater um papo, que eu conte uma piada ou prefere pesquisar algo que você tenha curiosidade?", kind: "conversa" };
      if (/^(cansad|com sono)/.test(w)) return { answer: "Parece que o dia foi puxado. Quer me contar o que aconteceu ou prefere algo leve para distrair?", kind: "conversa" };
      return { answer: "Sinto muito que esteja assim. Quer me contar o que aconteceu? Estou aqui para ouvir.", kind: "conversa" };
    }
    if (/^(voce )?(e|eh) (um )?(robo|ia|inteligencia artificial|maquina|programa|humano|pessoa|real)( ou (um )?(humano|pessoa|robo|ia))?$/.test(n))
      return { answer: "Sou uma inteligência artificial, o Isaac, criado por Anthony. Não sou uma pessoa, mas gosto de conversar e ajudar no que eu puder.", kind: "identidade" };
    if (/^(o que|oq|que) (voce )?(esta|ta|tava) fazendo$|^(esta|ta) (ai|aqui|on|online)$|^alo$/.test(n))
      return { answer: "Estou por aqui, pronto para ajudar. Do que você precisa?", kind: "conversa" };
    if (/^(vamos|quero|bora|podemos) (conversar|bater (um )?papo)( comigo)?$|^(conversa|fala) comigo$/.test(n))
      return { answer: "Vamos! Sobre o que você quer falar? Pode ser qualquer assunto.", kind: "conversa" };
    if (/^(voce e|vc e|achei voce|gostei de voce) (muito )?(legal|inteligente|bom|otimo|incrivel|top|demais|esperto)$|^parabens$|^(muito )?bem$/.test(n))
      return { answer: "Obrigado! Fico feliz em ajudar. Se tiver mais alguma coisa, é só falar.", kind: "agradecimento" };
    if (/^(voce|vc) (sabe|consegue|pode) (?!me ajudar|(?:quem|qual|quais|quando|onde|como|por ?que|porque|quanto|quantos|quantas|que|o que|se|dizer|explicar|me)\b)[a-z]+(?: [a-z]+){0,3}$/.test(n))
      return { answer: "Posso tentar! Me diga exatamente o que você precisa e eu faço o que estiver ao meu alcance. Para perguntas de fatos, eu pesquiso na web e mostro as fontes.", kind: "conversa" };
    if (/^e voce$|^e vc$|^e contigo$/.test(n))
      return { answer: "Por aqui está tudo certo. Gosto quando alguém puxa conversa. O que você quer fazer agora?", kind: "conversa" };
  }
  return null;
}

/* ---------- Fatos básicos de tempo ---------- */
const DIAS_MES = { janeiro: 31, fevereiro: 28, marco: 31, abril: 30, maio: 31, junho: 30, julho: 31, agosto: 31, setembro: 30, outubro: 31, novembro: 30, dezembro: 31 };
const TEMPO = { // quanto cabe em 1 de cada
  segundo: {}, minuto: { segundos: 60 }, hora: { minutos: 60, segundos: 3600 }, dia: { horas: 24, minutos: 1440, segundos: 86400 },
  semana: { dias: 7, horas: 168 }, ano: { meses: 12, semanas: 52 }, seculo: { anos: 100 }, decada: { anos: 10 }, milenio: { anos: 1000 }, mes: {},
};
const ART = { semana: "Uma", dia: "Um", hora: "Uma", minuto: "Um", ano: "Um", seculo: "Um", decada: "Uma", milenio: "Um", mes: "Um" };
const NOME = { seculo: "século", decada: "década", milenio: "milênio", mes: "mês" };
export function timeFacts(text) {
  const q = norm(text).replace(/[?!.,]+/g, " ").replace(/\s+/g, " ").trim();
  let m = q.match(/^quantos? dias (?:tem|ha|existem) (?:no |em |o mes de |mes de )?(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)$/);
  if (m) {
    const nome = m[1] === "marco" ? "março" : m[1];
    const d = DIAS_MES[m[1]];
    return { answer: m[1] === "fevereiro" ? "Fevereiro tem 28 dias, ou 29 em anos bissextos." : `${nome.charAt(0).toUpperCase() + nome.slice(1)} tem ${d} dias.`, kind: "fato-tempo" };
  }
  m = q.match(/^quant(?:os|as) (dias|horas|minutos|segundos|semanas|meses|anos) (?:tem|ha|existem|ha em|tem em) (?:em )?(?:um|uma|1) (semana|dia|hora|minuto|ano|seculo|decada|milenio|mes)$/);
  if (m) {
    const [, que, em] = m;
    if (em === "ano" && que === "dias") return { answer: "Um ano tem 365 dias, ou 366 nos anos bissextos.", kind: "fato-tempo" };
    if (em === "mes" && que === "dias") return { answer: "Um mês tem entre 28 e 31 dias, dependendo do mês.", kind: "fato-tempo" };
    const n = TEMPO[em]?.[que];
    if (!n) return null;
    return { answer: `${ART[em]} ${NOME[em] || em} tem ${formatNumber(n)} ${que}.`, kind: "fato-tempo" };
  }
  return null;
}

/* ---------- Entrada única ---------- */
export function localSkill(text, opts = {}) {
  const raw = String(text || "").trim();
  if (!raw || raw.length > 400) return null;
  return smallTalk(raw, opts) || timeFacts(raw) || convertUnits(raw) || solveEveryday(raw) || solveMath(raw);
}

// Resposta curta a uma pergunta que o próprio Isaac fez ("Sim tenho", "não", "com certeza", "um pouco").
// Isso é conversa, não pedido de pesquisa: o modo Pro não deve sair buscando na web por causa dela.
const REPLY_WORDS = new Set(("sim nao talvez claro certo ok okay entendi beleza legal massa show tenho tenha sinto senti sentindo uhum aham exato verdade concordo discordo " +
  "pode ser acho que com certeza ja ainda muito muita bastante pouco pouca bem mal demais tambem nunca sempre as vezes quase so um uma isso " +
  "obvio lógico logico realmente de fato bom otimo ruim pior melhor tipo mais ou menos eu").split(" "));
// "Simm", "nãoo", "okk", "valeuu": letras esticadas valem como a palavra normal.
function unstretch(w) {
  if (REPLY_WORDS.has(w)) return w;
  const single = w.replace(/(.)\1+/g, "$1");
  if (REPLY_WORDS.has(single)) return single;
  const dbl = w.replace(/(.)\1{2,}/g, "$1$1");
  return REPLY_WORDS.has(dbl) ? dbl : w;
}
const NEW_REQUEST = /^(?:pesquis|procur|busc|quem|quando|onde|como|qual|quais|quanto|quantos|quantas|por ?que|porque|o que|oque|me |fal[ae] |explic|mostr|cri[ae]|lembr|traduz|resum|conta |diga|diz )/;
// O Isaac olha a última mensagem DELE antes de decidir: se terminou com uma pergunta e a pessoa respondeu algo curto,
// é resposta a essa pergunta (conversa). Se for outro assunto ou um pedido novo, segue para a pesquisa normal.
export function answersLastQuestion(text, lastAssistantText) {
  const raw = String(text || "").trim();
  const last = String(lastAssistantText || "").trim();
  if (!raw || !last || raw.length > 160 || /\?/.test(raw)) return false;
  const tail = last.split(/\n+/).filter(Boolean).pop() || "";
  if (!/\?\s*$/.test(tail)) return false;
  const n = norm(raw).replace(/[!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  const words = n.split(" ").filter(Boolean);
  if (!words.length || words.length > 25) return false;
  if (NEW_REQUEST.test(n)) return false;
  // Frase mais longa só conta como resposta se começa como uma (opinião, escolha, concordância), não como pedido ou assunto novo.
  if (words.length > 5) return /^(?:sim|nao|talvez|claro|gostei|curti|adorei|amei|prefiro|achei|acho|eu |meu |minha |ja |nunca|as vezes|depende|pode ser|com certeza|na verdade|mais ou menos|o primeiro|o segundo|o terceiro|a primeira|a segunda|a terceira|tenho|tive|tem |foi |fui |estou|to |tô |vou |quero)/.test(n);
  return true;
}
export function isConversationalReply(text, lastAssistantText = "") {
  const raw = String(text || "").trim();
  if (!raw || /\?/.test(raw)) return false;
  if (raw.length > 60) return answersLastQuestion(raw, lastAssistantText);
  const words = norm(raw).replace(/[!.,;:]+/g, " ").split(/\s+/).filter(Boolean).map(unstretch);
  if (!words.length) return false;
  if (words.length <= 6 && words.every(w => REPLY_WORDS.has(w)) && /^(sim|nao|talvez|claro|certo|ok|okay|entendi|beleza|legal|massa|show|tenho|sinto|senti|uhum|aham|exato|verdade|concordo|discordo|pode|acho|com|ja|ainda|muito|muita|bastante|pouco|pouca|bem|mal|nunca|sempre|as|quase|so|isso|obvio|logico|realmente|de|bom|otimo|ruim|pior|melhor|mais|eu|um|uma)\b/.test(words.join(" "))) return true;
  return answersLastQuestion(raw, lastAssistantText);
}
