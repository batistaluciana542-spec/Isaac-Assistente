import fs from "node:fs/promises";
import path from "node:path";
const FILE=process.env.ISAAC_MEMORY_FILE||path.join(process.cwd(),"isaac-memory.json");
const DEFAULT={version:4,facts:{},examples:[],corrections:[],associations:{},stats:{seen:0,positive:0,negative:0,learned:0,reinforced:0,corrections:0,feedback:0}};
export async function loadMemory(){try{const data=JSON.parse(await fs.readFile(FILE,"utf8"));return{...DEFAULT,...data,facts:{...DEFAULT.facts,...(data.facts||{})},examples:Array.isArray(data.examples)?data.examples:[],corrections:Array.isArray(data.corrections)?data.corrections:[],associations:{...DEFAULT.associations,...(data.associations||{})},stats:{...DEFAULT.stats,...(data.stats||{})}}}catch{return structuredClone(DEFAULT)}}
let queue=Promise.resolve();
export function saveMemory(memory){queue=queue.then(async()=>{const tmp=FILE+".tmp";await fs.writeFile(tmp,JSON.stringify(memory,null,2),"utf8");await fs.rename(tmp,FILE)}).catch(()=>{});return queue}