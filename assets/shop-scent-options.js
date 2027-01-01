/* Scent toiletries: a shopper picks a product, then a priced size.
   Unpriced sizes stay hidden so the shop never shows $0. */
(function (root) {
  function isSellable(option) {
    if (!option || option.in_stock === false || option.price_todo === true) return false;
    var price = Number(option.price);
    return Number.isFinite(price) && price > 0;
  }

  function sellablePrices(variants) {
    var prices = [];
    (variants || []).forEach(function (variant) {
      if (Array.isArray(variant.sizes)) {
        variant.sizes.forEach(function (size) {
          if (isSellable(size)) prices.push(Number(size.price));
        });
      } else if (isSellable(variant)) {
        prices.push(Number(variant.price));
      }
    });
    return prices;
  }

  function minSellablePrice(variants) {
    var prices = sellablePrices(variants);
    if (!prices.length) return null;
    return Math.min.apply(null, prices);
  }

  function hasNestedSizes(variants) {
    return Array.isArray(variants) && variants.some(function (variant) {
      return Array.isArray(variant.sizes);
    });
  }

  function visibleSizes(variant) {
    return (variant && Array.isArray(variant.sizes) ? variant.sizes : []).filter(isSellable);
  }

  function cartName(scent, product, size) {
    return [scent, product, size].filter(Boolean).join(' — ');
  }

  function isPreviewHost(hostname) {
    var host = String(hostname || '');
    return host === 'localhost' || host === '127.0.0.1' || /^deploy-preview-\d+--/.test(host);
  }

  function sizesFor(prefix, code) {
    return [
      { label: '330 ml bottle', sku: prefix + '-' + code + '-330', price: 26.99, in_stock: true },
      { label: '1 gallon jug', sku: prefix + '-' + code + '-GAL', price: 99.99, in_stock: true },
      { label: '5 gallon pail', sku: prefix + '-' + code + '-PAIL', price: 349.99, in_stock: true }
    ];
  }

  function scentVariants(prefix) {
    return [
      { label: 'Body Wash', sizes: sizesFor(prefix, 'BW') },
      { label: 'Shampoo', sizes: sizesFor(prefix, 'SH') },
      { label: 'Conditioner', sizes: sizesFor(prefix, 'CD') }
    ];
  }

  var PREVIEW_SCENTS = [
    { match: 'Bella Donna Hydrating Body Wash - The Body Bar', name: 'Bella Donna', prefix: 'BD' },
    { match: 'Cabin Hydrating Body Wash - The Body Bar', name: 'Cabin', prefix: 'CAB' },
    { match: 'Cedar and Saffron Hydrating Body Wash - The Body Bar', name: 'Cedar & Saffron', prefix: 'CS' },
    { match: 'Coconut Lime Hydrating Body Wash - The Body Bar', name: 'Coconut Lime', prefix: 'CL' }
  ];

  function applyPreviewFallback(products, hostname) {
    if (!isPreviewHost(hostname)) return products || [];
    return (products || []).map(function (product) {
      if (hasNestedSizes(product.variants)) return product;
      var scent = PREVIEW_SCENTS.filter(function (item) { return item.match === product.name; })[0];
      if (!scent) return product;
      return Object.assign({}, product, {
        name: scent.name,
        category: 'Toiletries & Wellness',
        price: 26.99,
        variant_type: 'Product',
        variants: scentVariants(scent.prefix)
      });
    });
  }

  var api = {
    isSellable: isSellable,
    sellablePrices: sellablePrices,
    minSellablePrice: minSellablePrice,
    hasNestedSizes: hasNestedSizes,
    visibleSizes: visibleSizes,
    cartName: cartName,
    isPreviewHost: isPreviewHost,
    applyPreviewFallback: applyPreviewFallback
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ShopScentOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
