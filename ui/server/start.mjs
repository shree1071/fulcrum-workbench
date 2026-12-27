import { createStore } from './store.mjs';
import { gateway } from './gateway.mjs';
const env = process.env;
const origin = 'http://127.0.0.1:8787';
const url = env.VITE_SUPABASE_URL || '';
const hosted = env.FULCRUM_HOSTED_SYNC === 'enabled';
const store = await createStore();
const app = gateway(store, {
  geminiKey: env.GEMINI_API_KEY,
  origin,
  publishableKey: env.VITE_CLERK_PUBLISHABLE_KEY || env.CLERK_PUBLISHABLE_KEY,
  url,
  key: env.VITE_SUPABASE_PUBLISHABLE_KEY,
  hosted,
  operators: (env.FULCRUM_OPERATOR_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
});
app.listen(8787, '127.0.0.1', () => console.log('Fulcrum accounts', origin));
