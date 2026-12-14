const UNCERTAINTY=/\b(talvez|provavelmente|possivelmente|pode ser|acho que|não tenho certeza|nao tenho certeza|parece que)\b/i;
const UNSAFE_META=/\b(instru[cç][aã]o oculta|system prompt|cadeia de pensamento|chain of thought)\b/i;

export function normalizeConfidence(value){
 const n=Number(value);
 return Number.isFinite(n)?Math.max(0,Math.min(1,n)):0;
}

export function validateLearning({type,content,confidence,source="grok"}={}){
 const kind=String(type||"example").trim().toLowerCase();
 const text=String(content||"").trim();
 const score=normalizeConfidence(confidence);
 if(!["rule","correction","fact","example"].includes(kind))return{ok:false,reason:"invalid_type"};
 if(text.length<4||text.length>2000)return{ok:false,reason:"invalid_length"};
 if(score<0.75)return{ok:false,reason:"low_confidence"};
 if(UNSAFE_META.test(text))return{ok:false,reason:"meta_instruction"};
 if(UNCERTAINTY.test(text)&&score<0.9)return{ok:false,reason:"uncertain"};
 if(kind==="fact"&&score<0.9)return{ok:false,reason:"fact_threshold"};
 if(kind==="correction"&&source==="grok"&&score<0.85)return{ok:false,reason:"correction_threshold"};
 return{ok:true,confidence:score,type:kind,content:text};
}

export function validateFact({key,value,confidence}={}){
 const k=String(key||"").trim(),v=String(value||"").trim(),score=normalizeConfidence(confidence);
 if(!k||!v||k.length>300||v.length>1000)return{ok:false,reason:"invalid_fact"};
 if(score<0.9)return{ok:false,reason:"low_confidence"};
 if(UNCERTAINTY.test(v)||UNSAFE_META.test(v))return{ok:false,reason:"uncertain_or_meta"};
 return{ok:true,key:k,value:v,confidence:score};
}

export function scoreAnswer({answer="",question="",sources=0,confidence=0}={}){
 const a=String(answer||"").trim(),q=String(question||"").trim();
 let score=normalizeConfidence(confidence);
 if(a.length<20)score-=0.12;
 if(a.length>2500)score-=0.08;
 if(q.length>0&&a.toLowerCase()===q.toLowerCase())score-=0.35;
 if(sources>0)score+=Math.min(0.12,sources*0.04);
 if(UNCERTAINTY.test(a))score-=0.04;
 return Number(Math.max(0,Math.min(1,score)).toFixed(3));
}
