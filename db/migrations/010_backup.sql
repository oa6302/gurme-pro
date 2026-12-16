-- Yedek alabilmek için platform rolü bütün tabloları okuyabilmeli (kiracı rolüne hiçbir ek yetki verilmez).
do $$ declare t record; begin
  for t in select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') loop
    execute format('grant select on %I to gp_platform', t.relname);
    if t.relrowsecurity and not exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=t.relname and 'gp_platform'=any(p.roles) and p.cmd in ('ALL','SELECT') and p.qual='true') then
      execute format('create policy yedek_oku on %I for select to gp_platform using (true)', t.relname); end if;
  end loop;
end $$;
grant select on all sequences in schema public to gp_platform;
