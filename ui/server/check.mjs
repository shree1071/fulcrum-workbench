import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
const client = createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const result = await client.from('todos').select('title').limit(1);
assert.ifError(result.error);
assert.equal(result.data[0]?.title, 'Verify Fulcrum workspace connectivity');
console.log(result.data[0].title);
const privateRead = await client.from('fulcrum_workspace').select('kind').limit(1);
assert.equal(privateRead.error?.code, '42501');
console.log('Private workspace denied to anonymous reader');
