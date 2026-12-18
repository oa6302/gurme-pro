-- Platform yöneticisi bir işletmeyi bütün verisiyle silebilsin: platform rolüne her tabloda silme yetkisi ve politikası.
do $$ declare t record; begin
  for t in select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') loop
    execute format('grant delete on %I to gp_platform', t.relname);
    if t.relrowsecurity and not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=t.relname and 'gp_platform'=any(p.roles) and p.cmd in ('ALL','DELETE') and p.qual='true') then
      execute format('create policy platform_sil on %I for delete to gp_platform using (true)', t.relname); end if;
  end loop;
end $$;
