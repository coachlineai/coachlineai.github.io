alter table private.admin_bugs
  add column investigation_id uuid,
  add column investigation_requested_at timestamptz,
  add column investigation_started_at timestamptz,
  add column investigation_finished_at timestamptz,
  add column investigation_claim uuid,
  add column investigation_check text,
  add column investigation_finding text;

-- Run a first check in the same transaction as the click. Only aggregate evidence leaves the database.
create function private.admin_incident_check(b private.admin_bugs) returns text
language plpgsql stable set search_path='' as $$
declare affected integer; later integer;
begin
  if split_part(b.fingerprint,':',1)='turn' then
    with failed as (
      select t.creator_id,t.client_phone,max(t.received_at) last_failure
      from public.coach_phone_turns t
      where t.creator_id::text=split_part(b.fingerprint,':',2)
        and t.state=split_part(b.fingerprint,':',3)
        and t.received_at between b.first_seen and b.last_seen
      group by t.creator_id,t.client_phone
    )
    select count(*),count(*) filter(where exists(
      select from public.coach_phone_turns t where t.creator_id=f.creator_id
      and t.client_phone=f.client_phone and t.received_at>f.last_failure and t.state='accepted'
    )) into affected,later from failed f where f.client_phone is not null;
    return format('%s recorded occurrences. Affected client lines: %s. Lines with a later accepted reply: %s.',b.occurrences,affected,later);
  end if;
  return format('%s recorded occurrences. Last observed %s UTC.',b.occurrences,to_char(b.last_seen at time zone 'UTC','YYYY-MM-DD HH24:MI'));
end $$;

create or replace function private.admin_triage(bug text,action text) returns void
language plpgsql security definer set search_path='' as $$
declare b private.admin_bugs;
begin
  perform private.require_workspace_admin();
  if action='read_all' then
    update private.admin_bugs set read_at=now() where read_at is null;
    return;
  end if;
  select * into strict b from private.admin_bugs where fingerprint=bug for update;
  if action='Investigating' then
    if b.status='Investigating' and b.investigation_id is not null and b.investigation_finished_at is null then return; end if;
    update private.admin_bugs set status='Investigating',read_at=now(),investigation_id=gen_random_uuid(),
      investigation_requested_at=now(),investigation_started_at=null,investigation_claim=null,investigation_finished_at=null,
      investigation_finding=null,investigation_check=private.admin_incident_check(b)
      where fingerprint=bug;
  elsif action='read' then
    update private.admin_bugs set read_at=coalesce(read_at,now()) where fingerprint=bug;
  elsif action in ('Open','Resolved') then
    update private.admin_bugs set status=action,read_at=coalesce(read_at,now()),investigation_claim=null where fingerprint=bug;
  else raise exception 'Unknown action'; end if;
end $$;

update private.admin_bugs b set investigation_check=private.admin_incident_check(b),investigation_id=gen_random_uuid(),
  investigation_requested_at=now() where status='Investigating' and investigation_id is null;

-- A worker that stops mid-investigation can be retried. Late results from a previous claim are discarded.
create function private.claim_bug_investigation()
returns table(request_id uuid,claim_id uuid,fingerprint text,title text,details text,source text,first_seen timestamptz,last_seen timestamptz,initial_check text)
language sql set search_path='' as $$
  with candidate as (
    select b.fingerprint from private.admin_bugs b where b.status='Investigating' and b.investigation_id is not null
      and b.investigation_finished_at is null and (b.investigation_claim is null or b.investigation_started_at<now()-interval '30 minutes')
    order by b.investigation_requested_at,b.fingerprint limit 1 for update skip locked
  )
  update private.admin_bugs b set investigation_started_at=now(),investigation_claim=gen_random_uuid()
  from candidate c where b.fingerprint=c.fingerprint
  returning b.investigation_id,b.investigation_claim,b.fingerprint,b.title,b.details,b.source,b.first_seen,b.last_seen,b.investigation_check;
$$;
create function private.finish_bug_investigation(request_id uuid,claim_id uuid,finding text)
returns boolean language plpgsql set search_path='' as $$
begin
  if nullif(trim(finding),'') is null or length(finding)>3500 then raise exception 'Expected a short investigation report'; end if;
  update private.admin_bugs set investigation_finding=trim(finding),investigation_finished_at=now(),investigation_claim=null,read_at=null
  where investigation_id=request_id and investigation_claim=claim_id and status='Investigating' and investigation_finished_at is null;
  return found;
end $$;
revoke all on function private.admin_incident_check(private.admin_bugs),private.claim_bug_investigation(),private.finish_bug_investigation(uuid,uuid,text)
  from public,anon,authenticated;
