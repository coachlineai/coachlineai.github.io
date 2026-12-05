create or replace function public.creator_voice_audience() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('voiceEnabled',exists(select from public.creator_elevenlabs_voices where creator_id=auth.uid() and enabled),
 'voiceOnly',exists(select from public.creator_reply_preferences where creator_id=auth.uid() and reply_mode='voice_only'),
 'count',(select count(*) from public.coach_client_intake c where c.creator_id=auth.uid() and not c.creator_takeover and private.creator_send_eligible(c)
 and public.client_elevenlabs_voice(c.client_key,c.creator_id) is not null))
$$;
