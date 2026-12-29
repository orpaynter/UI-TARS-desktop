-- Undoes 20261228160000_desktop_launch.sql. Deletes any documents people added in the app.
do $$
declare f regprocedure; b text; op text;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('desktop_access', 'desktop_plans', 'desktop_add_document', 'desktop_list_documents',
        'desktop_delete_document', 'desktop_pending_chunks', 'desktop_set_embedding', 'desktop_search', 'desktop_stats')
  loop
    execute format('drop function %s', f);
  end loop;
  foreach b in array array['inspection_photos', 'claim_documents', 'user_avatars'] loop
    foreach op in array array['select', 'insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on storage.objects', 'desktop_owner_' || b || '_' || op);
    end loop;
  end loop;
end
$$;
drop table if exists public.desktop_document_chunks, public.desktop_documents, public.desktop_price_tiers;
