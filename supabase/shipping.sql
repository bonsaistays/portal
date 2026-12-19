-- Bonsai Stays — product weights for shipping
-- Run once in the Portal Supabase project (zmbhpebiiyqdfqznruwz): SQL Editor -> New query -> paste -> Run.
-- Safe to re-run.
--
-- weight_kg is the weight of ONE unit, in kilograms. It is set in the portal (Shop -> edit product)
-- and never shown to customers. Leave it blank for "not set yet" (the shop assumes 1 kg so shipping is
-- never accidentally free); enter 0 for items that don't ship, such as gift cards.

alter table public.products add column if not exists weight_kg numeric;
