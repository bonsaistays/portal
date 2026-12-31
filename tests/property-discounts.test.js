const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const migrationSql = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261231060000_property_discounts.sql'),
  'utf8',
);

describe('property discount migration', () => {
  it('adds property discount columns and an admin-only range table', () => {
    assert.match(migrationSql, /add column if not exists discount_type text/i);
    assert.match(migrationSql, /add column if not exists discount_value numeric/i);
    assert.match(migrationSql, /create table if not exists public\.property_discount_ranges/i);
    assert.match(migrationSql, /admin_all_property_discount_ranges/);
    assert.match(migrationSql, /public\.is_admin\(\)/);
    assert.doesNotMatch(migrationSql, /create (or replace )?view public\.public_properties/i);
    assert.doesNotMatch(migrationSql, /alter view public\.public_properties/i);
    assert.match(migrationSql, /add column if not exists block_tag text/i);
    assert.match(migrationSql, /create table if not exists public\.property_block_tags/i);
    assert.match(migrationSql, /admin_all_property_block_tags/);
  });
});
