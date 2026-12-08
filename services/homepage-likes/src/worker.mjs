const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function hash(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readSmallJson(request) {
  if (!request.body) throw new Error('invalid');
  const reader = request.body.getReader();
  let bytes = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512) throw new Error('large');
      chunks.push(value);
    }
    const body = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(body));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGIN === origin;
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Vary': 'Origin',
      'X-Content-Type-Options': 'nosniff',
      ...(allowed ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Visitor-Id',
        'Access-Control-Max-Age': '600'
      } : {})
    };
    const reply = (body, status = 200, extra = {}) => new Response(
      JSON.stringify(body), { status, headers: { ...headers, ...extra } }
    );
    const url = new URL(request.url);
    if (url.pathname !== '/api/likes') return reply({ error: 'Not found' }, 404);
    if (origin && !allowed) return reply({ error: 'Origin not allowed' }, 403);
    if (request.method === 'OPTIONS') {
      return allowed ? new Response(null, { status: 204, headers }) : reply({ error: 'Origin required' }, 403);
    }
    if (!['GET', 'PUT'].includes(request.method)) {
      return reply({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT, OPTIONS' });
    }
    try {
      if (request.method === 'GET') {
        const visitor = request.headers.get('X-Visitor-Id');
        if (visitor && !UUID.test(visitor)) return reply({ error: 'Invalid visitor' }, 400);
        const key = visitor ? await hash(visitor.toLowerCase()) : '';
        const state = await env.DB.prepare(
          'SELECT COUNT(*) AS count, EXISTS(SELECT 1 FROM homepage_likes WHERE visitor_hash = ?) AS liked FROM homepage_likes'
        ).bind(key).first();
        return reply({ count: Number(state.count), liked: Boolean(state.liked) });
      }
      // CORS is a browser boundary, not authentication. This public endpoint is rate-limited.
      if (!allowed) return reply({ error: 'Origin required' }, 403);
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) {
        return reply({ error: 'JSON required' }, 415);
      }
      if (!env.WRITE_LIMITER) return reply({ error: 'Service not configured' }, 503);
      const rate = await env.WRITE_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!rate.success) return reply({ error: 'Please try again shortly' }, 429, { 'Retry-After': '60' });
      let body;
      try { body = await readSmallJson(request); }
      catch (error) { return reply({ error: 'Invalid request' }, error.message === 'large' ? 413 : 400); }
      if (!body || !UUID.test(body.visitorId || '') || typeof body.liked !== 'boolean') {
        return reply({ error: 'Invalid visitor or state' }, 400);
      }
      const key = await hash(body.visitorId.toLowerCase());
      const mutation = body.liked
        ? env.DB.prepare('INSERT OR IGNORE INTO homepage_likes (visitor_hash) VALUES (?)').bind(key)
        : env.DB.prepare('DELETE FROM homepage_likes WHERE visitor_hash = ?').bind(key);
      // D1 batches are transactional: duplicate requests cannot increment a separate counter.
      const [, state] = await env.DB.batch([
        mutation,
        env.DB.prepare('SELECT COUNT(*) AS count, EXISTS(SELECT 1 FROM homepage_likes WHERE visitor_hash = ?) AS liked FROM homepage_likes').bind(key)
      ]);
      return reply({ count: Number(state.results[0].count), liked: Boolean(state.results[0].liked) });
    } catch {
      return reply({ error: 'Likes temporarily unavailable' }, 503);
    }
  }
};
