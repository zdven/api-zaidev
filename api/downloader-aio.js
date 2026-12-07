'use strict';

const crypto = require('crypto');

const SOURCE = 'https://vidssave.com/';
const API_ORIGIN = 'https://api.vidssave.com';
const API_PREFIX = '/api/contentsite_api';
const STREAM_PREFIX = '/sse/contentsite_api';
const AUTH_CODE = '4c9b7d21';
const STREAM_AUTH = '20250901majwlqo';
const HOST_DOMAIN = 'api-ak.vidssave.com';
const AGENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const CIPHER_KEYS = ['4c9b7d2e'.repeat(3) + '4c9b7d21', 'rz18efAXUbdiaO7k'];

function unpackData(rawData) {
  if (rawData && typeof rawData === 'object') return rawData;
  if (typeof rawData !== 'string') return rawData;
  const trimmed = rawData.trim();
  if (!trimmed) return rawData;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch (_) {}
  }
  for (const secret of CIPHER_KEYS) {
    try {
      const key = Buffer.from(secret, 'utf8');
      const iv = Buffer.from(secret.slice(0, 16), 'utf8');
      const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
      decipher.setAutoPadding(false);
      const buf = Buffer.concat([
        decipher.update(Buffer.from(trimmed, 'base64')),
        decipher.final()
      ]);
      const text = buf.toString('utf8').replace(/\0+$/, '').trim();
      const firstBrace = text.search(/[\{\[]/);
      const cleanJson = firstBrace >= 0 ? text.slice(firstBrace) : text;
      if (cleanJson.startsWith('{') || cleanJson.startsWith('[')) return JSON.parse(cleanJson);
    } catch (_) {}
  }
  return rawData;
}

async function sendFormPost(routePath, formFields) {
  const response = await fetch(`${API_ORIGIN}${API_PREFIX}${routePath}`, {
    method: 'POST',
    headers: {
      'User-Agent': AGENT_UA,
      Origin: 'https://vidssave.com',
      Referer: SOURCE,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams(formFields).toString(),
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const error = new Error(`Permintaan provider gagal (${response.status})${detail ? `: ${detail}` : ''}`);
    error.statusCode = response.status;
    throw error;
  }
  const raw = await response.text();
  try { return JSON.parse(raw); } catch (_) { return unpackData(raw); }
}

async function inspectMedia(mediaUrl) {
  const body = await sendFormPost('/media/parse', {
    hostname: 'vidssave.com', auth: AUTH_CODE, domain: HOST_DOMAIN,
    origin: 'source', link: mediaUrl
  });
  const decoded = unpackData(body?.data ?? body);
  if (body && typeof body === 'object' && body.status !== undefined && body.status !== 1 && !decoded?.resources) {
    const error = new Error(body.msg || body.status_code || 'Gagal mengambil detail media.');
    error.statusCode = 400;
    throw error;
  }
  const rawList = Array.isArray(decoded?.resources) ? decoded.resources
    : Array.isArray(decoded?.formats) ? decoded.formats : [];
  const resources = rawList.map((item, index) => {
    const format = item.format || item.ext || '';
    const type = item.type || (['mp3', 'm4a', 'wav', 'aac', 'ogg'].includes(String(format).toLowerCase()) ? 'audio' : 'video');
    return {
      resource_id: item.resource_id ?? item.id ?? index + 1,
      quality: item.quality || item.label || item.resolution || '',
      format,
      type,
      size: item.size || 0,
      download_url: item.download_url || item.url || null,
      resource_content: item.resource_content || item.request || null
    };
  });
  return {
    id: decoded?.id || null,
    title: decoded?.title || '',
    thumbnail: decoded?.thumbnail || '',
    duration: decoded?.duration || 0,
    resources
  };
}

async function readSseDownloadLink(taskId) {
  const streamUrl = new URL(`${API_ORIGIN}${STREAM_PREFIX}/media/download_query`);
  streamUrl.search = new URLSearchParams({
    auth: STREAM_AUTH, domain: HOST_DOMAIN, task_id: taskId,
    download_domain: 'vidssave.com', origin: 'content_site'
  }).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(streamUrl, {
      headers: { 'User-Agent': AGENT_UA, Accept: 'text/event-stream', Referer: SOURCE },
      signal: controller.signal
    });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        try {
          const parsed = JSON.parse(line.slice(5).trim());
          const candidate = parsed?.download_link || parsed?.url || parsed?.data?.download_link;
          if (candidate) { controller.abort(); return candidate; }
        } catch (_) {}
      }
    }
    return null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSingleResource(resource, outputFormat) {
  if (resource.download_url) return { download_link: resource.download_url, direct_url: resource.download_url };
  if (!resource.resource_content) return { download_link: null, direct_url: null };
  const fields = {
    hostname: 'vidssave.com', auth: AUTH_CODE, domain: HOST_DOMAIN,
    request: resource.resource_content, no_encrypt: '1'
  };
  if (outputFormat) fields.output = outputFormat;
  let response;
  try { response = await sendFormPost('/media/download', fields); }
  catch (_) { return { download_link: null, direct_url: null }; }
  const task = unpackData(response?.data ?? response);
  let downloadLink = task?.download_link || task?.url || null;
  if (!downloadLink && task?.task_id) downloadLink = await readSseDownloadLink(task.task_id);
  if (!downloadLink) return { download_link: null, direct_url: null };
  let directUrl = downloadLink;
  try {
    const probe = await fetch(downloadLink, {
      headers: { 'User-Agent': AGENT_UA, Referer: SOURCE },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000)
    });
    try { await probe.body?.cancel(); } catch (_) {}
    const location = probe.headers.get('location');
    if (location) directUrl = new URL(location, downloadLink).toString();
  } catch (_) {}
  return { download_link: downloadLink, direct_url: directUrl };
}

module.exports = {
  name: 'All Downloader',
  desc: 'Ambil metadata dan tautan unduhan video/audio dari URL media yang didukung Vidssave. Mendukung semua format atau filter kualitas.',
  category: 'Downloader',
  method: 'GET',
  path: '/downloader/aio',
  parameters: {
    url: { type: 'string', required: true, example: 'https://www.youtube.com/watch?v=VIDEO_ID' },
    mode: { type: 'string', required: false, example: 'all', selection: ['all', 'quality'] },
    quality: { type: 'string', required: false, example: '720p / 360p / mp3' },
    output: { type: 'string', required: false, example: 'mp3' }
  },
  async run(req, res) {
    const meta = { creator: '𝓩aidie - t.me/zdven', domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, payload) => res.status(code).json({ ...meta, ...payload });
    const targetUrl = String(req.query.url || '').trim();
    const mode = String(req.query.mode || 'all').trim().toLowerCase();
    const quality = String(req.query.quality || '').trim();
    const output = String(req.query.output || '').trim();

    let parsedUrl;
    try { parsedUrl = new URL(targetUrl); } catch (_) {
      return reply(400, { status: false, message: 'Parameter url wajib berupa URL yang valid.' });
    }
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return reply(400, { status: false, message: 'URL hanya boleh menggunakan http atau https.' });
    }
    if (!['all', 'quality'].includes(mode)) {
      return reply(400, { status: false, message: 'mode harus all atau quality.' });
    }
    if (mode === 'quality' && !quality) {
      return reply(400, { status: false, message: 'Parameter quality wajib diisi saat mode=quality.' });
    }

    try {
      const info = await inspectMedia(targetUrl);
      if (!info.resources.length) return reply(404, { status: false, message: 'Tidak ada format media yang tersedia.' });
      let targets = info.resources;
      if (mode === 'quality') {
        const wanted = quality.toLowerCase();
        const wantedNoP = wanted.replace(/p$/i, '');
        targets = info.resources.filter(item => {
          const q = String(item.quality || '').toLowerCase();
          const format = String(item.format || '').toLowerCase();
          return q === wanted || q.replace(/p$/i, '') === wantedNoP || format === wanted;
        });
        if (!targets.length) return reply(404, { status: false, message: `Kualitas "${quality}" tidak ditemukan.` });
      }

      if (mode === 'all' && targets.length > 8) targets = targets.slice(0, 8);
      const resolved = await Promise.all(targets.map(async item => {
        const links = await resolveSingleResource(item, output);
        return {
          resource_id: item.resource_id,
          quality: item.quality,
          format: item.format,
          type: item.type,
          size: item.size,
          download_link: links.download_link,
          direct_url: links.direct_url
        };
      }));
      return reply(200, {
        status: true,
        message: 'Media berhasil diproses.',
        data: {
          url: targetUrl,
          mode,
          id: info.id,
          title: info.title,
          thumbnail: info.thumbnail,
          duration: info.duration,
          media: {
            video: resolved.filter(item => item.type === 'video'),
            audio: resolved.filter(item => item.type === 'audio')
          }
        }
      });
    } catch (error) {
      const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 502;
      console.error('[All Downloader]', error.message);
      return reply(status, { status: false, message: error.message || 'Gagal memproses URL media melalui Vidssave.' });
    }
  }
};
