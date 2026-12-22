-- Same access as before, checked once per query instead of once per row.
--
-- A bare is_platform_admin() in a policy runs for every row the reader may not see, so each
-- page slowed down as other sites and organisations added rows. Inside a select, Postgres
-- works it out once. These are the tables that grow every day.

alter policy deliveries_select on public.deliveries
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));

alter policy delivery_lines_select on public.delivery_lines
  using (exists (select 1 from public.deliveries d
                 where d.id = delivery_id and d.site_id in (select public.auth_site_ids()))
         or (select public.is_platform_admin()));

alter policy stock_batches_select on public.stock_batches
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));

alter policy site_products_select on public.site_products
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));

alter policy expiry_actions_select on public.expiry_actions
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));

alter policy rotation_checks_select on public.rotation_checks
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));

alter policy waste_events_select on public.waste_events
  using (site_id in (select public.auth_site_ids()) or (select public.is_platform_admin()));
