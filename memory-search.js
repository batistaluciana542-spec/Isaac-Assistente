import { searchConversation, recentConversation } from "./conversation.js";
import { similarity } from "./brain.js";

export async function retrieveContext(question,{sessionId="default",limit=10,allSessions=false}={}){
  const [matches,recent]=await Promise.all([
    searchConversation(question,{sessionId,limit:limit*3,allSessions}),
    recentConversation(sessionId,20,{allSessions})
  ]);
  const scored=new Map();
  for(const m of matches){
    const semantic=similarity(question,m.content);
    const scopeBonus=!allSessions&&m.sessionId===sessionId?0.08:0;
    const score=m._score*.5+semantic*.42+scopeBonus;
    scored.set(m.id,{...m,_score:score});
  }
  for(const m of recent){
    if(!scored.has(m.id))scored.set(m.id,{...m,_score:.06});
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
