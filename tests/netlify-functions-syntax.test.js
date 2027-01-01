const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');

const functionsDir = path.join(__dirname, '../netlify/functions');
const requireFromFunctions = createRequire(path.join(functionsDir, 'package.json'));

function listJsFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJsFiles(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out.sort();
}

describe('netlify function smoke tests', () => {
  const files = listJsFiles(functionsDir);

  it('parses every Netlify function and library file', () => {
    assert.ok(files.length > 0);
    for (const file of files) {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      assert.equal(result.status, 0, `${path.relative(functionsDir, file)} failed syntax check:\n${result.stderr}`);
    }
  });

  it('requires every top-level Netlify function without a load error', () => {
    const topLevel = fs.readdirSync(functionsDir)
      .filter((name) => name.endsWith('.js'))
      .sort();
    assert.ok(topLevel.includes('price-check.js'));
    for (const name of topLevel) {
      assert.doesNotThrow(() => {
        requireFromFunctions(`./${name}`);
      }, `${name} failed to load`);
    }
  });

  it('does not redeclare prop in price-check', () => {
    const src = fs.readFileSync(path.join(functionsDir, 'price-check.js'), 'utf8');
    assert.doesNotMatch(src, /const prop = pricedProp/);
    const decls = src.match(/\b(?:const|let|var)\s+prop\b/g) || [];
    assert.equal(decls.length, 0);
  });
});
