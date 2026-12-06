begin;
-- Run in a rolled-back transaction. All phone numbers and additional creators are fixtures.
do $test$
declare
 line text; sender constant text:='+12025550184'; john uuid:=gen_random_uuid(); whitney uuid:=gen_random_uuid();
 page uuid; owner uuid; r jsonb; k uuid; ref uuid:=gen_random_uuid(); greeting text; first_invite uuid;
begin
 select phone_line into strict line from private.creator_directory_line;
 if exists(select from public.coach_client_intake where phone=sender) then raise exception 'test phone in use'; end if;
 select creator_id into strict owner from private.creator_directory where slug='matthias';
 r:=public.route_creator_message(sender,line,'Hi','hello');
 if r->>'action' is distinct from 'menu' or r->>'text' not like '%• Mathias%' then raise exception 'first text: %',r; end if;
 if exists(select from public.coach_client_intake where phone=sender) then raise exception 'picker enrolled sender'; end if;
 perform public.finish_creator_menu(sender,line,'hello',true);
 if public.route_creator_message(sender,line,'Hi','hello')->>'action'<>'silent' then raise exception 'menu replay'; end if;
 r:=public.route_creator_message(sender,line,'mahtis','typo');
 if r->>'action' is distinct from 'invite' or (r->>'owner')::uuid is distinct from owner then raise exception 'typo route: %',r; end if;
 first_invite:=(r->>'token')::uuid;
 k:=public.accept_direct_coaching_invite_with_visit(first_invite,'matthias',true,true,ref);
 if k is null or not public.pilot_client_ready(owner,sender) then raise exception 'direct consent'; end if;
 if public.route_creator_message(sender,line,'','photo')->>'owner' is distinct from owner::text then raise exception 'photo routing'; end if;
 insert into auth.users(id,email) values(john,'john-'||john||'@example.invalid'),(whitney,'whitney-'||whitney||'@example.invalid');
 insert into public.profiles(id,full_name) values(john,'John Example'),(whitney,'Whitney Example') on conflict do nothing;
 insert into public.creator_pages(slug) values('shared-test-john') returning id into page;
 insert into public.page_members values(page,john);
 insert into public.published_pages(page_id,slug,content) values(page,'shared-test-john','{"name":"John Example"}');
 insert into public.creator_pages(slug) values('shared-test-whitney') returning id into page;
 insert into public.page_members values(page,whitney);
 insert into public.published_pages(page_id,slug,content) values(page,'shared-test-whitney','{"name":"Whitney Example"}');
 r:=public.page_message_entry('shared-test-john');
 if r->>'line' is distinct from line or r->>'greeting' is distinct from 'Whassup John' then raise exception 'page greeting'; end if;
 r:=public.route_creator_message(sender,line,r->>'greeting','john');
 if (r->>'owner')::uuid is distinct from john or r->>'slug' is distinct from 'shared-test-john' then raise exception 'john selection'; end if;
 perform public.accept_direct_coaching_invite((r->>'token')::uuid,'shared-test-john',true,true);
 if public.pilot_client_ready(owner,sender) or not public.pilot_client_ready(john,sender) then raise exception 'switch bindings'; end if;
 begin
   perform public.accept_direct_coaching_invite(first_invite,'matthias',true,true);
   raise exception 'stale link accepted';
 exception when no_data_found then null; end;
 if public.route_creator_message(sender,line,'here is a photo','john-photo')->>'owner' is distinct from john::text then raise exception 'switch persistence'; end if;
 r:=public.route_creator_message(sender,line,'Whassup NO_SUCH_COACH','unknown');
 if r->>'action' is distinct from 'menu' or r->>'text' not like '%• Whitney Example%' or r->>'text' not like '%• John Example%' then raise exception 'unknown name'; end if;
 r:=public.route_creator_message(sender,line,'Whitney','pick');
 if r->>'owner' is distinct from whitney::text then raise exception 'bare selection'; end if;
 perform public.route_creator_message(sender,line,'STOP','stop');
 if public.route_creator_message(sender,line,'Whassup John','stopped')->>'action'<>'silent' then raise exception 'opt out'; end if;
 perform public.route_creator_message(sender,line,'START','start');
 update public.published_pages set content=jsonb_set(content,'{name}','"John Example"') where slug='shared-test-whitney';
 r:=public.route_creator_message(sender,line,'Whassup John','ambiguous');
 if r->>'action' is distinct from 'menu' or r->>'text' not like '%(@shared-test-john)%' then raise exception 'name collision'; end if;
 greeting:=public.page_message_entry('shared-test-john')->>'greeting';
 if greeting is distinct from 'Whassup John (@shared-test-john)' or public.route_creator_message(sender,line,greeting,'disambiguate')->>'owner' is distinct from john::text then raise exception 'slug resolution'; end if;
end $test$;
rollback;
