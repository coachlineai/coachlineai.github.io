// This limits preparation only. Never race an outbound send: its acceptance may be ambiguous.
export async function replyWithin<T>(run:()=>Promise<T>,ms:number):Promise<T|null>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
   return await Promise.race([Promise.resolve().then(run).catch(()=>null),
     new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),ms);})]);
 }finally{if(timer!==undefined)clearTimeout(timer);}
}
