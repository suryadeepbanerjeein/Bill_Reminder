import { monitor, request, database } from './_lib/probes.js';

const { VITE_SUPABASE_URL: base, VITE_SUPABASE_ANON_KEY: key } = process.env;
export default monitor({
  async app() {
    const site = await request('https://billreminder.suryadeepbanerjee.in/');
    if (site.status !== 200 || !site.headers.get('content-type')?.includes('text/html')) return 'unavailable';
    const html = await site.text();
    if (!html.includes('<title>Bill Reminder</title>') || !html.includes('/assets/')) return 'unavailable';
    return database(base, key, 'bills?select=id');
  },
  async auth() {
    if (!key || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) return 'unavailable';
    const r = await request(new URL('/auth/v1/health', base), { headers: { apikey: key } });
    if (r.status !== 200) return 'unavailable';
    const data = await r.json();
    return data.version && /gotrue|auth/i.test(data.name) ? 'ready' : 'unavailable';
  },
});
