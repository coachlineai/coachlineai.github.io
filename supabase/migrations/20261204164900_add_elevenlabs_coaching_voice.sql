create table public.creator_elevenlabs_voices (
  creator_id uuid primary key references auth.users(id) on delete cascade,
  enrollment uuid not null default gen_random_uuid(),
  consent_at timestamptz not null default now(),
  voice_id text unique,
  previewed_at timestamptz,
  enabled boolean not null default false,
  check (not enabled or (voice_id is not null and previewed_at is not null))
);
alter table public.creator_elevenlabs_voices enable row level security;
revoke all on public.creator_elevenlabs_voices from public, anon, authenticated;
grant select, insert, update, delete on public.creator_elevenlabs_voices to service_role;

alter table public.coach_client_intake
  add column elevenlabs_offer_at timestamptz,
  add column elevenlabs_consent_at timestamptz;

create function public.client_elevenlabs_voice(client uuid, owner_id uuid)
returns text language sql stable security invoker set search_path='' as $$
  select v.voice_id from public.creator_elevenlabs_voices v
  join public.coach_client_intake c on c.creator_id=v.creator_id
  where c.client_key=client and c.creator_id=owner_id and v.enabled
    and c.elevenlabs_consent_at is not null and c.coaching_processing_consent_at is not null
    and c.completed_at is not null and not c.coaching_paused
    and public.coach_has_paid_access(c.creator_id,c.phone);
$$;

create function public.client_elevenlabs_command(client uuid, handle text, command text, imessage boolean)
returns text language plpgsql security invoker set search_path='' as $$
declare
  c public.coach_client_intake;
  answer text;
begin
  select * into strict c from public.coach_client_intake where client_key=client for update;
  if exists(select from public.client_activity where client_id=client and event_key='voice-command:'||handle) then return null; end if;
  if command='VOICE OFF' then
    update public.coach_client_intake set elevenlabs_consent_at=null, elevenlabs_offer_at=null where client_key=client;
    answer := 'Voice notes are off. I’ll reply by text.';
  elsif c.coaching_paused or c.coaching_processing_consent_at is null or not public.coach_has_paid_access(c.creator_id,c.phone) then
    answer := 'Complete your paid coaching setup and enable personalized coaching before turning on voice notes.';
  elsif imessage is not true then
    answer := 'Voice notes are available in iMessage. I can reply by text here.';
  elsif not exists(select from public.creator_elevenlabs_voices where creator_id=c.creator_id and enabled) then
    answer := 'Your coach hasn’t enabled their AI voice yet. You can keep chatting by text.';
  elsif command='VOICE YES' and c.elevenlabs_offer_at > now()-interval '1 day' then
    update public.coach_client_intake set elevenlabs_consent_at=now(),elevenlabs_offer_at=null where client_key=client;
    answer := 'AI voice notes are on. Text VOICE OFF anytime for text-only replies.';
  else
    update public.coach_client_intake set elevenlabs_offer_at=now() where client_key=client;
    answer := 'Want AI voice notes in your trainer’s voice? ElevenLabs receives the words of each spoken reply and Sendblue delivers the audio. Text VOICE YES to agree. You can also keep chatting by text.';
  end if;
  insert into public.client_activity(client_id,event_key,kind,body) values(client,'voice-command:'||handle,'client',command);
  return answer;
end;
$$;
revoke all on function public.client_elevenlabs_voice(uuid,uuid),public.client_elevenlabs_command(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.client_elevenlabs_voice(uuid,uuid),public.client_elevenlabs_command(uuid,text,text,boolean) to service_role;
