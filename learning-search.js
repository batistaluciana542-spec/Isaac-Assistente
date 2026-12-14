import fs from "node:fs/promises";
import path from "node:path";

const LOCAL_FILE=process.env.ISAAC_LEARNING_FILE||path.join(process.cwd(),"isaac-learning-store.json");

function normalize(text){
 return String(text||"").toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .replace(/[^a-z0-9\s]/g," ")
  .replace(/\s+/g," ").trim();
}

function tokens(text){
 const stop=new Set(["a","o","as","os","um","uma","uns","umas","de","da","do","das","dos","e","em","no","na","nos","nas","por","para","com","sem","que","qual","quais","quem","como","onde","quando","me","te","se","sobre","foi","era","é","ser","sao","são"]);
 return normalize(text).split(" ").filter(x=>x.length>2&&!stop.has(x));
}

function score(query,content,meta=""){
 const q=tokens(query), c=new Set(tokens(content+" "+meta));
 if(!q.length)return 0;
 let hits=0;
 for(const t of q)if(c.has(t))hits++;
 return hits/q.length;
}

export async function searchPersistentLearning(query,{limit=8,minScore=0.2}={}){
 const q=String(query||"").trim();
 if(!q)return[];
 let db={conversations:[],learning:[]};
 try{db=JSON.parse(await fs.readFile(LOCAL_FILE,"utf8"));}catch{}
 const rows=Array.isArray(db.learning)?db.learning:[];
 return rows.map((row,index)=>{
  const metadata=typeof row?.metadata==="object"?JSON.stringify(row.metadata):String(row?.metadata||"");
  return {...row,_score:score(q,String(row?.content||""),metadata),_index:index};
 }).filter(x=>x._score>=Number(minScore)||Number(x.confidence||0)>=0.9&&score(q,String(x.content||""),JSON.stringify(x.metadata))>0)
 .sort((a,b)=>b._score-a._score||Number(b.confidence||0)-Number(a.confidence||0)||b._index-a._index)
 .slice(0,Math.max(1,Number(limit)||8))
 .map(({_score,_index,...row})=>({...row,score:Number(_score.toFixed(3))}));
}

export function formatLearningContext(rows, maxChars=6000){
 return (Array.isArray(rows)?rows:[]).map((x,i)=>`[Aprendizado ${i+1}] tipo=${x.learning_type||x.type||"example"} confiança=${Number(x.confidence||0).toFixed(2)} fonte=${x.source||"isaac"}\n${String(x.content||"").slice(0,1200)}`).join("\n\n").slice(0,Math.max(1000,maxChars));
}
