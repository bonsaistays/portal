-- Guest shop product: Bonsai Bathrobe (no embroidery), $89.99 CAD.
-- Apply after this PR is approved. Do not apply from this preview branch
-- against production until that review is complete.
--
-- The repo has no bathrobe image file. This row reuses the existing plain
-- white Bonsai Bath Robe photo already used by the shop. That photo shows
-- no embroidery.
--
-- Guest and partner shops both read in-stock rows from public.products, so
-- the product will appear in both shops once this migration is applied.

insert into public.products (
  name,
  category,
  description,
  price,
  image_url,
  in_stock,
  sort_order
)
select
  'Bonsai Bathrobe (no embroidery)',
  'Linens & Towels',
  'A plain white Bonsai bathrobe with no embroidery.',
  89.99,
  'https://zmbhpebiiyqdfqznruwz.supabase.co/storage/v1/object/public/portal-uploads/photos/1797011676843-ei63j3jjm4l.jpeg',
  true,
  0
where not exists (
  select 1
  from public.products
  where name = 'Bonsai Bathrobe (no embroidery)'
);
