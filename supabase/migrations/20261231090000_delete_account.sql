-- "Delete account" (App Store guideline 5.1.1(v)): removes every row a user owns.
-- Called only by the delete-account edge function (service role), for the
-- signed-in user who asked for it. Tables are found by their user_id column,
-- so new tables are covered automatically; rows that other rows still point at
-- are retried after those are gone.
create or replace function public.delete_user_data(_uid uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  pending text[];
  failed text[];
  tname text;
  removed integer := 0;
  n integer;
  passes integer := 0;
begin
  if _uid is null then raise exception 'no user'; end if;
  select array_agg(c.table_name::text order by c.table_name)
    into pending
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
   where c.table_schema = 'public' and c.column_name = 'user_id' and t.table_type = 'BASE TABLE';
  loop
    failed := '{}';
    foreach tname in array coalesce(pending, '{}') loop
      begin
        execute format('delete from public.%I where user_id = $1', tname) using _uid;
        get diagnostics n = row_count;
        removed := removed + n;
      exception when foreign_key_violation then
        failed := failed || tname;
      end;
    end loop;
    exit when cardinality(failed) = 0;
    passes := passes + 1;
    if passes > 12 then raise exception 'could not delete rows in: %', failed; end if;
    pending := failed;
  end loop;
  return removed;
end;
$$;
revoke all on function public.delete_user_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_user_data(uuid) to service_role;
