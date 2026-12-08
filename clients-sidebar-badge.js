export function createClientsBadge(badge, request) {
  let snapshot=null, serial=0, pending=null;
  const render=data=>{
    const count=Number(data?.unread);
    if(!Number.isSafeInteger(count)||count<0||typeof data?.through_id!=='string')return false;
    snapshot=data;
    badge.textContent=count || '';
    badge.hidden=count===0;
    badge.parentElement.setAttribute('aria-label',count?'Clients, '+count+' with new activity':'Clients');
    return true;
  };
  async function refresh(){
    if(pending)return;
    const epoch=++serial;
    try{
      const result=await request();
      if(epoch===serial&&!result.error)render(result.data);
    }catch{/* An interrupted refresh must not overwrite newer state. */}
  }
  function open(){
    if(pending)return pending;
    const epoch=++serial;
    const original=snapshot;
    badge.hidden=true;
    badge.parentElement.setAttribute('aria-label','Clients');
    pending=Promise.resolve().then(async()=>{
      try{
        let watermark=original;
        if(!watermark){
          const fetched=await request();
          if(fetched.error)throw fetched.error;
          watermark=fetched.data;
        }
        if(!watermark?.unread){render(watermark);return;}
        const acknowledged=await request(watermark.through_id);
        if(acknowledged.error)throw acknowledged.error;
        if(epoch===serial)render(acknowledged.data);
      }catch{
        if(epoch===serial&&original)render(original);
      }finally{pending=null;}
    });
    return pending;
  }
  return {refresh,open};
}
