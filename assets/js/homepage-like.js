(() => {
  'use strict';
  const root = document.querySelector('[data-homepage-like]');
  if (!root) return;
  const button = root.querySelector('button');
  const label = root.querySelector('[data-like-label]');
  const count = root.querySelector('[data-like-count]');
  const status = root.querySelector('[data-like-status]');
  const storageKey = 'weiyi-homepage-like-visitor-v1';
  let visitorId;
  let temporary = false;
  try {
    visitorId = localStorage.getItem(storageKey);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(visitorId || '')) {
      visitorId = crypto.randomUUID();
      localStorage.setItem(storageKey, visitorId);
    }
  } catch {
    visitorId = crypto.randomUUID();
    temporary = true;
  }
  let current = null;
  let busy = false;
  async function request(method, liked) {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 8000);
    try {
      const response = await fetch(root.dataset.endpoint, {
        method, mode: 'cors', credentials: 'omit', cache: 'no-store', signal: abort.signal,
        headers: method === 'GET' ? { 'X-Visitor-Id': visitorId } : { 'Content-Type': 'application/json' },
        ...(method === 'PUT' ? { body: JSON.stringify({ visitorId, liked }) } : {})
      });
      if (!response.ok) throw new Error(response.status === 429 ? 'rate' : 'network');
      const data = await response.json();
      if (!Number.isSafeInteger(data.count) || data.count < 0 || typeof data.liked !== 'boolean') throw new Error('invalid');
      return data;
    } finally { clearTimeout(timeout); }
  }
  function render(data) {
    current = data;
    button.setAttribute('aria-pressed', String(data.liked));
    button.setAttribute('aria-label', `${data.liked ? 'Unlike' : 'Like'} this homepage. ${data.count} ${data.count === 1 ? 'like' : 'likes'}.`);
    label.textContent = data.liked ? 'Liked' : 'Like';
    count.textContent = new Intl.NumberFormat('en').format(data.count);
  }
  async function sync(desired) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try {
      render(await request(typeof desired === 'boolean' ? 'PUT' : 'GET', desired));
      status.textContent = temporary ? 'Browser storage is unavailable; your like is remembered only for this visit.' :
        (typeof desired === 'boolean' ? (current.liked ? 'Thank you for your support!' : 'Like removed.') : '');
    } catch (error) {
      // A timed-out PUT may have committed. Discard state so the next click re-reads it.
      current = null;
      label.textContent = 'Retry';
      button.setAttribute('aria-label', 'Retry loading homepage likes');
      status.textContent = error.message === 'rate' ? 'Too many requests. Please try again in a minute.' : 'Could not connect. Click to retry.';
    } finally {
      busy = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
  button.addEventListener('click', () => sync(current ? !current.liked : undefined));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') sync();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return;
    if (event.newValue !== visitorId) window.location.reload();
    else sync();
  });
  sync();
})();
