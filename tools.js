const FUNCTIONS=new Set(["sin","cos","tan","sqrt","abs","round","floor","ceil","log","ln","min","max","pow"]);
function tokenize(s){
  const out=[]; let i=0;
  while(i<s.length){
    if(/\s/.test(s[i])){i++;continue}
    const m=s.slice(i).match(/^(\d+(?:\.\d+)?|[()+\-*/%^,]|(?:sin|cos|tan|sqrt|abs|round|floor|ceil|log|ln|min|max|pow)\b)/i);
    if(!m) throw new Error("Expressão contém símbolo não permitido.");
    out.push(m[0].toLowerCase()); i+=m[0].length;
  }
  return out;
}
function calculate(expression){
  const t=tokenize(expression), p={i:0};
  function primary(){
    const x=t[p.i];
    if(x==="("){p.i++;const v=add();if(t[p.i]!==")")throw new Error("Parênteses incompletos.");p.i++;return v}
    if(/^[0-9]/.test(x||"")){p.i++;return Number(x)}
    if(FUNCTIONS.has(x)){
      p.i++; if(t[p.i]!=="(")throw new Error("Função precisa de parênteses.");
      p.i++; const args=[]; if(t[p.i]!==")"){args.push(add());while(t[p.i]===","){p.i++;args.push(add())}}
      if(t[p.i]!==")")throw new Error("Parênteses incompletos.");p.i++;
      const fn={sin:Math.sin,cos:Math.cos,tan:Math.tan,sqrt:Math.sqrt,abs:Math.abs,round:Math.round,floor:Math.floor,ceil:Math.ceil,log:Math.log10,ln:Math.log,min:Math.min,max:Math.max,pow:Math.pow}[x];
      return fn(...args);
    }
    throw new Error("Número ou operação inválida.");
  }
  function unary(){if(t[p.i]==="+"){p.i++;return unary()}if(t[p.i]==="-"){p.i++;return -unary()}return primary()}
  function power(){let v=unary();if(t[p.i]==="^"){p.i++;v=Math.pow(v,power())}return v}
  function mul(){let v=power();while(["*","/","%"].includes(t[p.i])){const op=t[p.i++],b=power();if(op==="*" )v*=b;else if(op==="/"){if(b===0)throw new Error("Divisão por zero.");v/=b}else v%=b}return v}
  function add(){let v=mul();while(["+","-"].includes(t[p.i])){const op=t[p.i++],b=mul();v=op==="+"?v+b:v-b}return v}
  const value=add();if(p.i!==t.length)throw new Error("Expressão incompleta.");if(!Number.isFinite(value))throw new Error("Resultado inválido.");return value;
}
function stats(values){
  const a=values.map(Number).filter(Number.isFinite);if(!a.length)throw new Error("Nenhum número válido.");
  const sorted=[...a].sort((x,y)=>x-y),sum=a.reduce((x,y)=>x+y,0),mean=sum/a.length;
  const median=sorted.length%2?sorted[(sorted.length-1)/2]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2;
  return {count:a.length,sum,mean,median,min:sorted[0],max:sorted.at(-1)};
}
function percentChange(oldValue,newValue){return oldValue===0?null:((newValue-oldValue)/Math.abs(oldValue))*100}
function convert(value,from,to){
  const f=from.toLowerCase(),t=to.toLowerCase(),aliases={m:"m",metro:"m",metros:"m",km:"km",quilometro:"km",quilometros:"km",cm:"cm",centimetro:"cm",centimetros:"cm",mm:"mm",milimetro:"mm",milimetros:"mm",kg:"kg",quilo:"kg",quilos:"kg",g:"g",grama:"g",gramas:"g",lb:"lb",libras:"lb",c:"c",celsius:"c",f:"f",fahrenheit:"f"};
  const a=aliases[f],b=aliases[t];if(!a||!b)throw new Error("Unidade não suportada.");
  if(["c","f"].includes(a)||["c","f"].includes(b)){let c=a==="c"?value:(value-32)*5/9;return b==="c"?c:c*9/5+32}
  const base={m:1,km:1000,cm:.01,mm:.001,kg:1,g:.001,lb:.45359237}[a],target={m:1,km:1000,cm:.01,mm:.001,kg:1,g:.001,lb:.45359237}[b];return value*base/target;
}
export function runTools(question){
  const q=String(question||"").trim(), n=q.replace(",",".");
  const spoken=n
    .replace(/\b(vezes|multiplicado por)\b/gi,"*")
    .replace(/\b(dividido por)\b/gi,"/")
    .replace(/\bmais\b/gi,"+")
    .replace(/\bmenos\b/gi,"-")
    .replace(/\bporcento\b/gi,"%");
  const compact=spoken.replace(/×/g,"*").replace(/\bx\b/gi,"*");
  const calcMatch=compact.match(/(?:quanto é|quanto e|calcule|calcular|resolva|resultado de)\s+([0-9+\-*/%^().\s]+)$/i) || compact.match(/^\s*([0-9]+(?:\s*[+\-*/%^]\s*[0-9]+)+)\s*$/i);
  if(calcMatch){try{return {type:"calculator",result:calculate(calcMatch[1]),detail:calcMatch[1]}}catch{}}
  const conv=q.match(/(-?\d+(?:[.,]\d+)?)\s*(km|m|metros?|cm|mm|kg|g|gramas?|lb|libras?|celsius|fahrenheit|°c|°f)\s*(?:para|em|to)\s*(km|m|metros?|cm|mm|kg|g|gramas?|lb|libras?|celsius|fahrenheit|°c|°f)/i);
  if(conv){try{return {type:"conversion",result:convert(Number(conv[1].replace(",",".")),conv[2].replace("°",""),conv[3].replace("°","")),detail:conv[0]}}catch{}}
  const nums=[...q.matchAll(/-?\d+(?:[.,]\d+)?/g)].map(x=>Number(x[0].replace(",",".")));
  if(/média|media|mediana|soma|maior|menor|mínimo|minimo|máximo|maximo|estatística|estatistica/.test(q)&&nums.length>=2){try{return {type:"statistics",result:stats(nums),detail:nums.join(", ")}}catch{}}
  const change=q.match(/(?:de|do)\s+(-?\d+(?:[.,]\d+)?)\s+(?:para|a)\s+(-?\d+(?:[.,]\d+)?)/i);
  if(change&&/(percent|por cento|aument|cresceu|queda|varia)/i.test(q)){const oldV=Number(change[1].replace(",",".")),newV=Number(change[2].replace(",","."));return {type:"percentChange",result:percentChange(oldV,newV),detail:change[0]}}
  return null;
}
export function formatToolResult(tool){
  if(!tool)return "";
  if(tool.type==="calculator")return "O resultado é "+tool.result+".";
  if(tool.type==="conversion")return "Conversão calculada pelo Isaac: "+tool.detail+" = "+tool.result;
  if(tool.type==="percentChange")return "Variação calculada pelo Isaac: "+(tool.result===null?"indefinida":tool.result.toFixed(2)+"%");
  if(tool.type==="statistics"){const r=tool.result;return "Estatísticas calculadas pelo Isaac: quantidade="+r.count+", soma="+r.sum+", média="+r.mean+", mediana="+r.median+", mínimo="+r.min+", máximo="+r.max;}
  return "";
}
