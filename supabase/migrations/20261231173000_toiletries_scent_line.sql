-- Scent toiletries line for the guest and partner shops.
-- Apply after this PR is approved. Do not apply from this preview branch
-- against production until that review is complete.
--
-- Moves the existing Body Bar body washes out of Local Goods and into
-- Toiletries & Wellness. Verified current body wash price: $26.99 CAD
-- on Bella Donna, Cabin, Cedar and Saffron, and Coconut Lime.
--
-- Every 330 ml bottle is $26.99. Every 1 gallon jug is $99.99.
-- Every 5 gallon pail is $349.99. All of those sizes are in stock.
--
-- The live catalog has four body wash scents. Cabin and Cedar and Saffron
-- stay separate, each with its own photo. Daniel's note grouped the scents
-- as Belladonna; Cabin, Cedar & Saffron; Coconut Lime. The shop keeps the
-- existing Bella Donna name.
--
-- This migration does not change Bonsai Bath Robe. Current prices are
-- $89.99 base and $109.99 for Robe with Custom Embroidery.
-- The separate no-embroidery robe remains in
-- 20261231171500_bonsai_bathrobe_no_embroidery.sql at $89.99.

update public.products
set
  name = 'Bella Donna',
  category = 'Toiletries & Wellness',
  price = 26.99,
  variant_type = 'Product',
  variants = '[
    {"label":"Body Wash","sizes":[
      {"label":"330 ml bottle","sku":"BD-BW-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"BD-BW-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"BD-BW-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Shampoo","sizes":[
      {"label":"330 ml bottle","sku":"BD-SH-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"BD-SH-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"BD-SH-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Conditioner","sizes":[
      {"label":"330 ml bottle","sku":"BD-CD-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"BD-CD-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"BD-CD-PAIL","price":349.99,"in_stock":true}
    ]}
  ]'::jsonb
where name in ('Bella Donna Hydrating Body Wash - The Body Bar', 'Bella Donna');

update public.products
set
  name = 'Cabin',
  category = 'Toiletries & Wellness',
  price = 26.99,
  variant_type = 'Product',
  variants = '[
    {"label":"Body Wash","sizes":[
      {"label":"330 ml bottle","sku":"CAB-BW-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CAB-BW-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CAB-BW-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Shampoo","sizes":[
      {"label":"330 ml bottle","sku":"CAB-SH-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CAB-SH-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CAB-SH-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Conditioner","sizes":[
      {"label":"330 ml bottle","sku":"CAB-CD-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CAB-CD-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CAB-CD-PAIL","price":349.99,"in_stock":true}
    ]}
  ]'::jsonb
where name in ('Cabin Hydrating Body Wash - The Body Bar', 'Cabin');

update public.products
set
  name = 'Cedar & Saffron',
  category = 'Toiletries & Wellness',
  price = 26.99,
  variant_type = 'Product',
  variants = '[
    {"label":"Body Wash","sizes":[
      {"label":"330 ml bottle","sku":"CS-BW-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CS-BW-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CS-BW-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Shampoo","sizes":[
      {"label":"330 ml bottle","sku":"CS-SH-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CS-SH-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CS-SH-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Conditioner","sizes":[
      {"label":"330 ml bottle","sku":"CS-CD-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CS-CD-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CS-CD-PAIL","price":349.99,"in_stock":true}
    ]}
  ]'::jsonb
where name in ('Cedar and Saffron Hydrating Body Wash - The Body Bar', 'Cedar & Saffron');

update public.products
set
  name = 'Coconut Lime',
  category = 'Toiletries & Wellness',
  price = 26.99,
  variant_type = 'Product',
  variants = '[
    {"label":"Body Wash","sizes":[
      {"label":"330 ml bottle","sku":"CL-BW-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CL-BW-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CL-BW-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Shampoo","sizes":[
      {"label":"330 ml bottle","sku":"CL-SH-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CL-SH-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CL-SH-PAIL","price":349.99,"in_stock":true}
    ]},
    {"label":"Conditioner","sizes":[
      {"label":"330 ml bottle","sku":"CL-CD-330","price":26.99,"in_stock":true},
      {"label":"1 gallon jug","sku":"CL-CD-GAL","price":99.99,"in_stock":true},
      {"label":"5 gallon pail","sku":"CL-CD-PAIL","price":349.99,"in_stock":true}
    ]}
  ]'::jsonb
where name in ('Coconut Lime Hydrating Body Wash - The Body Bar', 'Coconut Lime');
