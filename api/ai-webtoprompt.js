'use strict';

const BASE_URL = 'https://www.gitreverse.com';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BROWSER_HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept-Language': 'en-US,en;q=0.9'
};

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  throw error;
}

function normalizeUrl(input) {
  if (typeof input !== 'string' || !input.trim()) validationError('Parameter url wajib diisi.');
  const raw = input.trim();
  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try { url = new URL(withProtocol); } catch (_) { validationError(`URL tidak valid: ${raw}`); }
  if (!['http:', 'https:'].includes(url.protocol)) validationError('URL hanya mendukung http dan https.');
  url.hash = '';
  return url.href;
}

function toSlug(targetUrl) {
  const slug = new URL(targetUrl).hostname.toLowerCase()
    .replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) validationError('Tidak dapat membuat site slug dari URL tersebut.');
  return slug;
}

function parseEvent(block) {
  let name = 'message';
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  const raw = dataLines.join('\n');
  let data;
  try { data = JSON.parse(raw); } catch (_) { data = raw; }
  if (name === 'message' && data && typeof data === 'object' && data.type) name = data.type;
  return { name, data };
}

async function fetchDesign(siteSlug, designPath) {
  const apiUrl = `${BASE_URL}/api/website-design/${encodeURIComponent(siteSlug)}`;
  const fallbackUrl = designPath ? new URL(designPath, BASE_URL).href : apiUrl;
  const urls = [...new Set([apiUrl, fallbackUrl])];
  let lastError = 'Design system tidak tersedia.';

  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: {
          ...BROWSER_HEADERS,
          Accept: 'text/markdown,text/plain;q=0.9,*/*;q=0.8',
          Referer: `${BASE_URL}/designs/${siteSlug}`
        }
      });
      const content = await response.text();
      if (!response.ok) {
        lastError = `HTTP ${response.status} dari ${url}`;
        continue;
      }
      if (content.trim().startsWith('#')) {
        return { url, format: 'markdown', content: content.trim() };
      }
      lastError = `Format konten tidak dikenali dari ${url}`;
    } catch (error) {
      lastError = error.message || lastError;
    }
  }
  return { url: apiUrl, format: 'markdown', content: null, error: lastError };
}

async function scrapeWebToPrompt(inputUrl) {
  const startedAt = Date.now();
  const targetUrl = normalizeUrl(inputUrl);
  const siteSlug = toSlug(targetUrl);
  const pipeline = [];
  let doneEvent = null;

  const response = await fetch(`${BASE_URL}/api/reverse-website`, {
    method: 'POST',
    headers: {
      ...BROWSER_HEADERS,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Origin: BASE_URL,
      Referer: `${BASE_URL}/website/${siteSlug}`
    },
    body: JSON.stringify({ siteSlug, targetUrl, stream: true }),
    signal: AbortSignal.timeout(50000)
  });

  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`GitReverse API mengembalikan ${response.status}: ${body.slice(0, 300)}`);
    error.statusCode = response.status;
    throw error;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    const body = await response.text();
    throw new Error(`Respons GitReverse tidak sesuai: ${body.slice(0, 300)}`);
  }
  if (!response.body) throw new Error('Stream GitReverse kosong.');

  const handleEvent = event => {
    if (!event) return;
    if (event.name === 'status') {
      const message = typeof event.data === 'string' ? event.data : event.data?.message ?? event.data?.status;
      if (message) pipeline.push(String(message));
    } else if (event.name === 'done') {
      doneEvent = event.data;
    } else if (event.name === 'error') {
      const message = typeof event.data === 'string' ? event.data : event.data?.message ?? event.data?.error;
      throw new Error(message || 'GitReverse stream error.');
    }
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    let boundary;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      handleEvent(parseEvent(block));
    }
  }
  buffer += decoder.decode();
  handleEvent(parseEvent(buffer));

  if (!doneEvent) throw new Error('Stream GitReverse berakhir tanpa event done.');
  const prompt = String(doneEvent.prompt ?? '').trim();
  if (!prompt) throw new Error('GitReverse mengembalikan prompt kosong.');

  const design = await fetchDesign(siteSlug, doneEvent.designPath ?? '');
  return {
    success: true,
    target: targetUrl,
    siteSlug,
    engine: {
      platform: 'GitReverse',
      endpoint: `${BASE_URL}/api/reverse-website`,
      brandIdentityProvider: 'Firecrawl',
      model: null,
      modelNote: 'GitReverse tidak menyediakan informasi model prompt pada respons API.',
      fromCache: Boolean(doneEvent.fromCache),
      pipeline
    },
    prompt,
    design,
    durationMs: Date.now() - startedAt,
    generatedAt: new Date().toISOString()
  };
}

module.exports = {
  name: 'AI Web to Prompt',
  desc: 'Analisis website menggunakan GitReverse dan menghasilkan prompt beserta design system.',
  category: 'Artificial Intelligence',
  method: 'GET',
  path: '/ai/webtoprompt',
  parameters: {
    url: { type: 'string', required: true, example: 'https://example.com' }
  },
  async run(req, res) {
    const meta = { creator: '𝓩aidie - t.me/zdven', domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, payload) => res.status(code).json({ ...meta, ...payload });
    try {
      const inputUrl = req.method === 'GET' ? req.query.url : (req.body?.url || req.query.url);
      const data = await scrapeWebToPrompt(inputUrl);
      return reply(200, { status: true, message: 'Website berhasil dianalisis dan prompt berhasil dibuat.', data });
    } catch (error) {
      const status = Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode : 502;
      const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
      console.error('[AI Web to Prompt]', status, error.message);
      return reply(timedOut ? 504 : status, { status: false, message: timedOut ? 'GitReverse terlalu lama merespons. Coba lagi.' : (error.message || 'Gagal memproses website.') });
    }
  }
};
