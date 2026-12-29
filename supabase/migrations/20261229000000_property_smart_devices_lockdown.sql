begin;

alter table public.property_smart_devices enable row level security;

revoke all on table public.property_smart_devices from anon;
revoke all on table public.property_smart_devices from public;
grant select, insert, update, delete on table public.property_smart_devices to authenticated;
grant all on table public.property_smart_devices to service_role;

drop policy if exists "anon full access" on public.property_smart_devices;
drop policy if exists "admin_all_property_smart_devices" on public.property_smart_devices;

create policy "admin_all_property_smart_devices"
  on public.property_smart_devices
  for all
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create or replace function public.get_member_stay_smart_devices()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_member_id uuid;
  v_email text;
  v_property_id uuid;
  v_result json;
begin
  if (select auth.uid()) is null then
    return '[]'::json;
  end if;

  select m.id, nullif(lower(trim(m.email)), '')
    into v_member_id, v_email
  from public.members m
  where m.user_id = (select auth.uid())
  order by m.created_at
  limit 1;

  if v_member_id is null then
    return '[]'::json;
  end if;

  select b.property_id
    into v_property_id
  from public.bookings b
  where (
          (v_email is not null and lower(trim(b.guest_email)) = v_email)
          or b.member_id = v_member_id
          or (jsonb_typeof(b.guest_member_ids) = 'array' and b.guest_member_ids ? v_member_id::text)
        )
    and b.status in ('upcoming', 'active', 'confirmed')
    and b.check_out >= now()
  order by b.check_in
  limit 1;

  if v_property_id is null then
    return '[]'::json;
  end if;

  select coalesce(json_agg(json_build_object(
           'id', d.id,
           'property_id', d.property_id,
           'device_type', d.device_type,
           'provider', d.provider,
           'device_id', d.device_id,
           'name', d.name
         ) order by d.created_at), '[]'::json)
    into v_result
  from public.property_smart_devices d
  where d.property_id = v_property_id;

  return v_result;
end;
$$;

comment on function public.get_member_stay_smart_devices() is
  'Returns smart devices only for the signed-in member''s next upcoming/active stay property.';

revoke all on function public.get_member_stay_smart_devices() from public, anon;
grant execute on function public.get_member_stay_smart_devices() to authenticated, service_role;

commit;
