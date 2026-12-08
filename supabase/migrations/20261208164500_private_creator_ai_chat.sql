-- A distinct chat store. No client tables, SMS tools, or broadcast permissions.
create table private.creator_ai_chat_sessions (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history)='array' and jsonb_array_length(history)<=20),
  pending uuid,
  pending_at timestamptz,
  used_on date,
  uses integer not null default 0
);
alter table private.creator_ai_chat_sessions enable row level security;
revoke all on table private.creator_ai_chat_sessions from public, anon, authenticated;

create function public.creator_ai_chat_access()
returns boolean language sql stable security definer set search_path to '' as $$
  select private.active_session() and exists (
    select from public.page_members m join public.creator_pages p on p.id=m.page_id
    where m.user_id=(select auth.uid())
  )
$$;
revoke all on function public.creator_ai_chat_access() from public,anon;
grant execute on function public.creator_ai_chat_access() to authenticated;

create function public.creator_ai_chat_session(p_owner uuid,p_action text,p_request uuid default null,p_question text default null,p_answer text default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare session private.creator_ai_chat_sessions%rowtype; next_history jsonb; today date := (now() at time zone 'UTC')::date;
begin
  if not exists(select from public.page_members m join public.creator_pages p on p.id=m.page_id where m.user_id=p_owner) then
    return jsonb_build_object('state','forbidden');
  end if;
  if p_action='history' then
    select * into session from private.creator_ai_chat_sessions where owner_id=p_owner;
    return jsonb_build_object('state','ok','history',coalesce(session.history,'[]'::jsonb));
  end if;
  if p_action is null or p_action not in ('claim','finish','release') or p_request is null then
    return jsonb_build_object('state','invalid');
  end if;
  if p_action='claim' and (p_question is null or char_length(trim(p_question)) not between 1 and 1000) then
    return jsonb_build_object('state','invalid');
  end if;
  if p_action='claim' then
    insert into private.creator_ai_chat_sessions(owner_id) values(p_owner) on conflict do nothing;
  end if;
  select * into session from private.creator_ai_chat_sessions where owner_id=p_owner for update;
  if p_action='claim' then
    if session.history @> jsonb_build_array(jsonb_build_object('id',p_request)) then
      return jsonb_build_object('state','replayed','history',session.history);
    end if;
    if session.pending is not null and session.pending_at>now()-interval '90 seconds' then return jsonb_build_object('state','busy'); end if;
    if session.used_on=today and session.uses>=20 then return jsonb_build_object('state','limit'); end if;
    update private.creator_ai_chat_sessions set pending=p_request,pending_at=now(),used_on=today,
      uses=case when session.used_on=today then session.uses+1 else 1 end where owner_id=p_owner;
    return jsonb_build_object('state','claimed','history',session.history);
  end if;
  if session.pending is distinct from p_request then return jsonb_build_object('state','superseded'); end if;
  if p_action='release' then
    update private.creator_ai_chat_sessions set pending=null,pending_at=null where owner_id=p_owner;
    return jsonb_build_object('state','ok');
  end if;
  if p_question is null or p_answer is null or char_length(trim(p_question)) not between 1 and 1000 or char_length(trim(p_answer)) not between 1 and 4000 then
    return jsonb_build_object('state','invalid');
  end if;
  select coalesce(jsonb_agg(x.val order by x.n),'[]'::jsonb) into next_history
  from jsonb_array_elements(session.history||jsonb_build_array(jsonb_build_object('id',p_request,'question',trim(p_question),'answer',trim(p_answer)))) with ordinality x(val,n)
  where x.n>greatest(0,jsonb_array_length(session.history)+1-20);
  update private.creator_ai_chat_sessions set history=next_history,pending=null,pending_at=null where owner_id=p_owner;
  return jsonb_build_object('state','ok','history',next_history);
end $$;
revoke all on function public.creator_ai_chat_session(uuid,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.creator_ai_chat_session(uuid,text,uuid,text,text) to service_role;
