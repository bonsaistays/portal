#!/usr/bin/env node
/**
 * One-time merge of duplicate Guesty + iCal booking pairs.
 * Dry-run by default. Pass --apply to write.
 * Prints counts only.
 *
 * Required env: SUPABASE_URL, SUPABASE_SERVICE_KEY
 */

import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [new URL('../netlify/functions', import.meta.url).pathname] }));
const { mergeDuplicatePairs } = require('../netlify/functions/lib/guesty-merge.js');

const apply = process.argv.includes('--apply');
const SB_URL = process.env.SUPABASE_URL || 'https://zmbhpebiiyqdfqznruwz.supabase.co';
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SB_KEY) {
  console.error('Missing SUPABASE_SERVICE_KEY');
  process.exit(1);
}

const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
const summary = await mergeDuplicatePairs(sb, { apply });
console.log(JSON.stringify(summary));
