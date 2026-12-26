-- Staff receive a delivery while it is open; once closed it is the record, and only the people
-- who run the site may change it. The app already worked this way, but the API did not.
-- Managers correct lines through correct_delivery_line(), which keeps an audit trail.

-- `using` reads the row before the change and `with check` the row after it, so staff can
-- still close an open delivery.
drop policy deliveries_update on public.deliveries;
create policy deliveries_update on public.deliveries for update to authenticated
  using (
    site_id in (select public.auth_site_ids())
    and (status = 'draft' or public.can_manage_site(org_id))
  )
  with check (site_id in (select public.auth_site_ids()));

drop policy delivery_lines_insert on public.delivery_lines;
create policy delivery_lines_insert on public.delivery_lines for insert to authenticated
  with check (exists (select 1 from public.deliveries d
                      where d.id = delivery_id and d.site_id in (select public.auth_site_ids())
                        and (d.status = 'draft' or public.can_manage_site(d.org_id))));

drop policy delivery_lines_update on public.delivery_lines;
create policy delivery_lines_update on public.delivery_lines for update to authenticated
  using (exists (select 1 from public.deliveries d
                 where d.id = delivery_id and d.site_id in (select public.auth_site_ids())
                   and (d.status = 'draft' or public.can_manage_site(d.org_id))))
  with check (exists (select 1 from public.deliveries d
                      where d.id = delivery_id and d.site_id in (select public.auth_site_ids())
                        and (d.status = 'draft' or public.can_manage_site(d.org_id))));

drop policy delivery_lines_delete on public.delivery_lines;
create policy delivery_lines_delete on public.delivery_lines for delete to authenticated
  using (exists (select 1 from public.deliveries d
                 where d.id = delivery_id and d.site_id in (select public.auth_site_ids())
                   and (d.status = 'draft' or public.can_manage_site(d.org_id))));
