import { runTools, formatToolResult } from "./tools.js";
import { runPrimorisAction } from "./primoris-capabilities.js";

export const TOOL_REGISTRY = Object.freeze([
  {
    name: "calculator",
    description: "Calcula expressões, estatísticas, porcentagens e conversões.",
    external: true
  },
  {
    name: "primoris",
    description: "Executa ações persistentes do Isaac: tarefas, eventos, lembretes, estudos, oportunidades, notas e finanças.",
    external: true
  }
]);

export function toolCatalog(){
  return TOOL_REGISTRY.map(x=>x.name+": "+x.description).join("\n");
}

export async function executeRegisteredTool(name, command){
  const tool=String(name||"").toLowerCase();
  const q=String(command||"").trim();
  if(!q)return {ok:false,tool,command:q,answer:"Comando vazio."};

  if(tool==="calculator"){
    const result=runTools(q);
    return result
      ? {ok:true,tool,command:q,result,answer:formatToolResult(result)}
      : {ok:false,tool,command:q,answer:"A calculadora não reconheceu a expressão."};
  }

  if(tool==="primoris"){
    const result=await runPrimorisAction(q);
    return result
      ? {ok:true,tool,command:q,result,answer:result.answer||formatToolResult(result)}
      : {ok:false,tool,command:q,answer:"A ação não pôde ser executada."};
  }

  return {ok:false,tool,command:q,answer:"Ferramenta não registrada."};
}
