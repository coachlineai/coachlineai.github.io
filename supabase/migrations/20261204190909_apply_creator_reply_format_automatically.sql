-- The creator selects the reply format. Track an explicit request for text
-- separately from older clients who have never used a voice command.
alter table public.coach_client_intake
  add column voice_replies_disabled boolean not null default false;

update public.coach_client_intake c
set voice_replies_disabled = true
where c.elevenlabs_consent_at is null and exists (
  select 1 from public.client_activity a
  where a.client_id = c.client_key and a.event_key like 'voice-command:%' and a.body = 'VOICE OFF'
);

create or replace function public.client_elevenlabs_voice(client uuid, owner_id uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select v.voice_id
  from public.coach_client_intake c
  join public.creator_elevenlabs_voices v on v.creator_id = c.creator_id
  where c.client_key = client and c.creator_id = owner_id
    and v.enabled and c.voice_imessage and not c.voice_replies_disabled
    and c.coaching_processing_consent_at is not null and c.completed_at is not null
    and c.birth_date <= (current_date - interval '18 years')::date
    and not c.coaching_paused and public.coach_has_paid_access(c.creator_id, c.phone);
$$;

-- Old messages and saved instructions may still contain these commands.
-- Only an explicit request to stop voice overrides the creator's format.
create or replace function public.client_elevenlabs_command(client uuid, handle text, command text, imessage boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  c public.coach_client_intake;
  answer text;
begin
  if command is null or command not in ('VOICE OFF','VOICE ON','VOICE YES') then return null; end if;
  select * into strict c from public.coach_client_intake where client_key = client for update;
  if exists (select from public.client_activity where client_id = client and event_key = 'voice-command:' || handle) then return null; end if;

  if command = 'VOICE OFF' then
    update public.coach_client_intake set voice_replies_disabled = true, elevenlabs_offer_at = null, elevenlabs_consent_at = null
    where client_key = client;
    answer := 'You’ll get coaching replies by text.';
  elsif c.coaching_paused or c.coaching_processing_consent_at is null or not public.coach_has_paid_access(c.creator_id,c.phone) then
    answer := 'Complete your coaching setup to start receiving coaching replies.';
  elsif imessage is not true then
    answer := 'Your coach replies by text on this channel.';
  else
    update public.coach_client_intake set voice_replies_disabled = false, elevenlabs_offer_at = null where client_key = client;
    answer := 'Your coach’s saved reply format applies automatically. Send your coaching question here.';
  end if;

  insert into public.client_activity(client_id,event_key,kind,body) values(client,'voice-command:'||handle,'client',command);
  return answer;
end;
$$;
