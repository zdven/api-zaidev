'use strict';
const axios = require('axios');

const SEARCH_URL = 'https://www.youtube.com/youtubei/v1/search';
const CLIENT = { clientName: 'WEB', clientVersion: '2.20241202.01.00', hl: 'id', gl: 'ID' };

function textOf(value) {
  if (!value) return '';
  if (typeof value.simpleText === 'string') return value.simpleText;
  return (value.runs || []).map(x => x.text || '').join('');
}
function durationSeconds(value = '') {
  const p = value.split(':').map(Number);
  if (p.some(Number.isNaN)) return 0;
  if (p.length === 2) return p[0] * 60 + p[1];
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  return 0;
}
function collectVideos(data) {
  const out = [];
  const seen = new Set();
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.videoRenderer) {
      const v = node.videoRenderer;
      const id = v.videoId;
      if (id && !seen.has(id)) {
        seen.add(id);
        const thumbs = v.thumbnail?.thumbnails || [];
        const runs = v.ownerText?.runs || v.shortBylineText?.runs || [];
        const durationText = textOf(v.lengthText);
        out.push({
          id,
          title: textOf(v.title) || 'Unknown title',
          channel: runs.map(r => r.text || '').join('') || 'Unknown channel',
          duration: durationSeconds(durationText),
          durationText,
          views: textOf(v.viewCountText) || null,
          published: textOf(v.publishedTimeText) || null,
          url: `https://www.youtube.com/watch?v=${id}`,
          thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : null
        });
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(data);
  return out;
}

module.exports = {
  name: 'YT Search',
  desc: 'Cari video langsung dari YouTube.',
  category: 'YouTube',
  method: 'GET',
  path: '/search/ytsearch',
  parameters: {
    q: { type: 'string', required: true, example: 'NIKI Every Summertime' },
  },
  async run(req, res) {
    const meta = { creator: '𝓩aidie - t.me/zdven', domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, data) => res.status(code).json({ ...meta, ...data });
    const q = String(req.query.q || '').trim();
    if (!q) return reply(400, { status: false, message: 'Parameter q wajib diisi.' });
    try {
      const response = await axios.post(SEARCH_URL, {
        context: { client: CLIENT }, query: q
      }, {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          Origin: 'https://www.youtube.com',
          Referer: 'https://www.youtube.com/',
          'X-YouTube-Client-Name': '1',
          'X-YouTube-Client-Version': CLIENT.clientVersion
        }
      });
      const videos = collectVideos(response.data);
      return reply(200, {
        status: true,
        query: q,
        total: videos.length,
        result: videos
      });
    } catch (error) {
      console.error('[YT Search]', error.response?.status || error.message);
      return reply(502, { status: false, message: 'Pencarian YouTube gagal. Coba lagi nanti.' });
    }
  }
};
