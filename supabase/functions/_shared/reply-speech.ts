// Keep link destinations (including private dashboard tokens) out of text-to-speech.
export function spokenReply(text:string){
  const urls:string[]=[];
  const script=text.replace(/(?:https?:\/\/|www\.)[^\s<>"\]]+/gi,match=>{
    const url=match.replace(/[.,!?;:)]+$/,'');
    urls.push(url);
    return '';
  }).replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm,'').replace(/\s+/g,' ').trim();
  return {script:script.length<=5000 && /[\p{L}\p{N}]/u.test(script)?script:'',links:[...new Set(urls)].join('\n')};
}
