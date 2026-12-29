// Fixed probes only. Bound fan-out even when callers vary the query string.
export function monitor(checks) {
  const cache = new Map();
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    if (req.method !== 'GET') return res.status(405).end();
    const key = req.query?.check;
    if (typeof key !== 'string' || !Object.hasOwn(checks, key)) return res.status(404).end();
    let item = cache.get(key);
    if (!item || Date.now() >= item.until) {
      item = { until: Date.now() + 60000 };
      item.result = Promise.resolve().then(checks[key]).catch(() => 'unknown');
      cache.set(key, item);
    }
    const result = await item.result;
    const state = Date.now() >= item.until ? 'unknown' : result;
    const ok = ['ready','recent','stale','unobserved'].includes(state);
    const status = ok ? 200 : state === 'unknown' ? 502 : 503;
    res.status(status).json({ status: key + (ok ? '-ready' : '-' + state),
      ...(['recent','stale','unobserved'].includes(state) ? { activity: state } : {}) });
  };
}

export async function request(url, options = {}) {
  return fetch(url, { ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3500) });
}

export async function database(base, apikey, path) {
  if (!base || !apikey || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base)) return 'unavailable';
  const headers = { apikey };
  if (apikey.startsWith('eyJ')) headers.Authorization = 'Bearer ' + apikey;
  const r = await request(new URL('/rest/v1/' + path + '&limit=0', base), { headers, method: 'HEAD' });
  return r.status === 200 && r.headers.has('content-range') &&
    r.headers.get('content-type')?.includes('application/json') ? 'ready' : 'unavailable';
}
