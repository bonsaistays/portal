const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const migrationPath = path.join(root, 'supabase/migrations/20261231053000_properties_archived_at.sql');
const propertiesHtml = fs.readFileSync(path.join(root, 'portal/properties.html'), 'utf8');
const apiJs = fs.readFileSync(path.join(root, 'netlify/functions/api.js'), 'utf8');
const migrationSql = fs.readFileSync(migrationPath, 'utf8');

describe('property archive migration', () => {
  it('adds a nullable archived_at column idempotently', () => {
    assert.match(migrationSql, /add column if not exists archived_at timestamptz/i);
    assert.doesNotMatch(migrationSql, /drop table/i);
    assert.doesNotMatch(migrationSql, /delete from public\.properties/i);
  });

  it('keeps public_properties limited to active, non-archived rows', () => {
    assert.match(migrationSql, /create or replace view public\.public_properties/i);
    assert.match(migrationSql, /p\.active is true/);
    assert.match(migrationSql, /p\.archived_at is null/);
  });
});

describe('properties admin archive UI', () => {
  it('adds Archive, Unarchive, confirm, and Show archived controls', () => {
    assert.match(propertiesHtml, /Show archived \(0\)/);
    assert.match(propertiesHtml, /openArchiveModal/);
    assert.match(propertiesHtml, /Archive property\?/);
    assert.match(propertiesHtml, /unarchiveProperty/);
    assert.match(propertiesHtml, /archived_at: new Date\(\)\.toISOString\(\)/);
    assert.match(propertiesHtml, /active: false/);
    assert.match(propertiesHtml, /archived_at: null/);
  });

  it('hides archived properties from the default grid', () => {
    assert.match(propertiesHtml, /_showArchived \? archived : current/);
    assert.match(propertiesHtml, /function isArchived\(p\)/);
  });
});

describe('public property listing API', () => {
  it('reads the public_properties view instead of the base table', () => {
    assert.match(apiJs, /\.from\('public_properties'\)/);
    assert.doesNotMatch(apiJs, /\.from\('properties'\)/);
  });
});
