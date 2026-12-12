import { searchConversation, recentConversation } from "./conversation.js";
import { similarity } from "./brain.js";

export async function retrieveContext(question,{sessionId="default",limit=10}={}){
  const [matches,recent]=await Promise.all([
    searchConversation(question,{sessionId,limit:limit*2}),
    recentConversation(sessionId,20)
  ]);
  const scored=new Map();
  for(const m of matches){
    const semantic=similarity(question,m.content);
    const score=m._score*.55+semantic*.45;
    scored.set(m.id,{...m,_score:score});
  }
  for(const m of recent){
    if(!scored.has(m.id))scored.set(m.id,{...m,_score:.08});
  }
  return [...scored.values()]
    .sort((a,b)=>b._score-a._score||b.createdAt.localeCompare(a.createdAt))
    .slice(0,limit)
    .map(({_score,...m})=>({...m,relevance:Number(_score.toFixed(3))}));
}

export function formatContext(items){
  if(!items.length)return "";
  return items.map(m=>"["+m.role+"] "+m.content).join("\n");
}