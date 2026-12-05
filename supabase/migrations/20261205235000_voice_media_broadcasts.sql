create table public.creator_broadcast_assets (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('photo','video')), media_url text not null, created_at timestamptz not null default now()
);
alter table public.creator_broadcast_assets enable row level security;
revoke all on public.creator_broadcast_assets from public,anon,authenticated;
grant select,insert,delete on public.creator_broadcast_assets to service_role;

alter table private.creator_sends add column asset_id uuid references public.creator_broadcast_assets(id);
create function public.creator_voice_audience() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('voiceEnabled',exists(select from public.creator_elevenlabs_voices where creator_id=auth.uid() and enabled),
 'count',(select count(*) from public.coach_client_intake c where c.creator_id=auth.uid() and not c.creator_takeover and private.creator_send_eligible(c)
 and public.client_elevenlabs_voice(c.client_key,c.creator_id) is not null))
$$;
revoke all on function public.creator_voice_audience() from public,anon;
grant execute on function public.creator_voice_audience() to authenticated;

create function public.queue_creator_voice_broadcast(owner uuid, request uuid, asset uuid, voice text, note_url text, script text, links text)
returns int language plpgsql security definer set search_path='' as $$
declare batch jsonb:='[]'; media public.creator_broadcast_assets; queued int; previous private.creator_sends;
 display_message text:=concat_ws(E'\n',script,nullif(links,''));
begin
 if request is null or nullif(trim(script),'') is null or length(display_message)>1500 then raise exception 'Invalid announcement'; end if;
 insert into private.creator_sends(request_id,owner_id,message,asset_id) values(request,owner,display_message,asset) on conflict do nothing;
 if not found then
   select * into strict previous from private.creator_sends where owner_id=owner and request_id=request;
   if previous.message<>display_message or previous.asset_id is distinct from asset then raise exception 'Request already used'; end if;
   return (select count(*) from public.coaching_jobs where job_key='creator:'||request);
 end if;
 if asset is not null then
   select * into strict media from public.creator_broadcast_assets where id=asset and owner_id=owner;
   batch:=jsonb_build_array(jsonb_build_object('kind','coach','body',initcap(media.kind),'hostedMedia',media.media_url));
 end if;
 batch:=batch||jsonb_build_array(jsonb_build_object('kind','coach','body',script,'hostedMedia',note_url));
 if links<>'' then batch:=batch||jsonb_build_array(jsonb_build_object('kind','coach','body',links,'linkOnly',true));end if;
 insert into public.coaching_jobs(client_id,job_key,kind,input,messages)
 select c.client_key,'creator:'||request,'creator_message',jsonb_build_object('manual',false,'broadcastVoice',voice,'broadcastOwner',owner),batch
 from public.coach_client_intake c where c.creator_id=owner and not c.creator_takeover and private.creator_send_eligible(c)
 and public.client_elevenlabs_voice(c.client_key,c.creator_id)=voice;
 get diagnostics queued=row_count;
 if queued=0 then raise exception 'No eligible voice recipients'; end if;
 return queued;
end $$;
revoke all on function public.queue_creator_voice_broadcast(uuid,uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.queue_creator_voice_broadcast(uuid,uuid,uuid,text,text,text,text) to service_role;
