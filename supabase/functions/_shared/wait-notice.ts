// The client may never see the native indicator. Only acknowledge slow answers.
export function slowReplyNotice(send:()=>Promise<unknown>,delay=8000){
  let pending:Promise<unknown>|undefined;
  const timer=setTimeout(()=>{
    pending=send().catch(()=>console.warn('Wait notice delivery unconfirmed'));
  },delay);
  return async()=>{clearTimeout(timer);await pending;};
}

export function waitNoticeCopy(hip:string,language:string,voice:boolean){
  if(language==='es')return voice?'¡Te leí! Dame un segundo, te mando un audio.':'¡Te leí! Dame un segundo.';
  if(language==='fr')return voice?'Bien reçu ! Je te prépare un vocal.':'Bien reçu ! Donne-moi une seconde.';
  if(hip==='Whassup bro!')return voice?'Got you, bro. Give me a sec on that voice note.':'Got you, bro. Give me a sec.';
  if(hip)return voice?'Got you! Give me a sec on that voice note.':'Got you! Give me a sec.';
  return voice?'Got your message. Give me a moment for the voice note.':'Got your message. I’m working on your reply.';
}
