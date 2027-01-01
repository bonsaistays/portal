const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const scent = require('../assets/shop-scent-options');

const bodyWash = {
  label: 'Body Wash',
  sizes: [
    { label: '330 ml bottle', sku: 'BD-BW-330', price: 26.99, in_stock: true },
    { label: '1 gallon jug', sku: 'BD-BW-GAL', price: 99.99, in_stock: true },
    { label: '5 gallon pail', sku: 'BD-BW-PAIL', price: 349.99, in_stock: true }
  ]
};

describe('scent toiletry options', () => {
  it('shows every priced size, including the $26.99 bottle', () => {
    const visible = scent.visibleSizes(bodyWash);
    assert.deepEqual(visible.map((size) => size.sku), ['BD-BW-330', 'BD-BW-GAL', 'BD-BW-PAIL']);
    assert.equal(scent.minSellablePrice([bodyWash]), 26.99);
  });

  it('builds a cart name from scent, product, and size', () => {
    assert.equal(scent.cartName('Bella Donna', 'Shampoo', '1 gallon jug'), 'Bella Donna — Shampoo — 1 gallon jug');
  });

  it('uses the preview fallback only on deploy previews and localhost', () => {
    assert.equal(scent.isPreviewHost('deploy-preview-28--stellar-biscotti-e0bd66.netlify.app'), true);
    assert.equal(scent.isPreviewHost('localhost'), true);
    assert.equal(scent.isPreviewHost('bonsaistays.com'), false);
  });

  it('rewrites old body wash rows into scent cards only when variants are missing', () => {
    const rows = [{
      id: '1',
      name: 'Bella Donna Hydrating Body Wash - The Body Bar',
      category: 'Local Goods',
      price: 26.99,
      image_url: 'https://example.com/bella.png',
      in_stock: true,
      variants: null
    }];
    const next = scent.applyPreviewFallback(rows, 'deploy-preview-28--example.netlify.app');
    assert.equal(next[0].name, 'Bella Donna');
    assert.equal(next[0].category, 'Toiletries & Wellness');
    assert.equal(next[0].variants[0].sizes[0].price, 26.99);
    const unchanged = scent.applyPreviewFallback(rows, 'bonsaistays.com');
    assert.equal(unchanged[0].name, 'Bella Donna Hydrating Body Wash - The Body Bar');
  });
});
