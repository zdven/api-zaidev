'use strict';
const axios = require('axios');
const BASE = 'https://lrclib.net/api';
function normalize(s='') { return s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim(); }
module.exports = {
  name: 'Music Lyrics', desc: 'Cari lirik tersinkronisasi atau lirik biasa dari LRCLIB, mengikuti strategi pencarian Avora.',
  category: 'Music', method: 'GET', path: '/music/lyrics',
  parameters: {
    trackId: { type: 'string', required: false, example: 'YouTube video ID' },
    title: { type: 'string', required: true, example: 'Every Summertime' },
    artist: { type: 'string', required: false, example: 'NIKI' },
    duration: { type: 'number', required: false, example: 215 }
  },
  async run(req, res) {
    const meta = { creator: '𝓩aidie - t.me/zdven', domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, data) => res.status(code).json({ ...meta, ...data });
    const title = String(req.query.title || '').trim();
    const artist = String(req.query.artist || '').trim();
    const trackId = String(req.query.trackId || '').trim();
    const duration = Math.max(0, Number(req.query.duration) || 0);
    if (!title) return reply(400, { status: false, message: 'Parameter title wajib diisi.' });
    try {
      const headers = { 'User-Agent': 'AvoraMusic-API/1.0 (lyrics integration)' };
      let candidates = [];
      if (artist) {
        const r = await axios.get(`${BASE}/search`, { params: { track_name: title, artist_name: artist }, headers });
        if (Array.isArray(r.data)) candidates = r.data;
      }
      if (!candidates.length) {
        const r = await axios.get(`${BASE}/search`, { params: { q: `${title} ${artist}`.trim() }, headers });
        if (Array.isArray(r.data)) candidates = r.data;
      }
      const synced = candidates.filter(x => x.syncedLyrics && x.syncedLyrics.trim());
      const plain = candidates.filter(x => x.plainLyrics && x.plainLyrics.trim());
      const pool = synced.length ? synced : plain;
      if (!pool.length) return reply(404, { status: false, message: 'Lirik tidak ditemukan.' });
      const targetTitle = normalize(title), targetArtist = normalize(artist);
      pool.sort((a,b) => {
        const score = x => (normalize(x.trackName) === targetTitle ? 4 : normalize(x.trackName).includes(targetTitle) ? 2 : 0)
          + (targetArtist && normalize(x.artistName).includes(targetArtist) ? 2 : 0)
          - (duration > 0 ? Math.min(2, Math.abs(Number(x.duration || 0)-duration)/60) : 0);
        return score(b)-score(a);
      });
      const best = pool[0];
      const syncedLyrics = best.syncedLyrics || null;
      const plainLyrics = best.plainLyrics || null;
      const lines = syncedLyrics
        ? syncedLyrics.split(/\r?\n/).filter(Boolean).map(line => {
            const m = line.match(/^\[(\d{2}):(\d{2})(?:[.:](\d{2,3}))?\](.*)$/);
            if (!m) return { timeMs: null, text: line };
            const ms = Number(m[3] || 0) * (String(m[3] || '').length === 2 ? 10 : 1);
            return { timeMs: (Number(m[1])*60+Number(m[2]))*1000+ms, text: m[4].trim() };
          })
        : (plainLyrics || '').split(/\r?\n/).filter(Boolean).map((text, i) => ({ timeMs: null, text }));
      return reply(200, { status: true, result: {
        trackId: trackId || null, title: best.trackName || title, artist: best.artistName || artist,
        album: best.albumName || null, duration: best.duration || duration || null,
        isSynced: Boolean(syncedLyrics), syncedLyrics, plainLyrics, lines
      }});
    } catch (e) {
      console.error('[Music Lyrics]', e.message);
      return reply(502, { status: false, message: 'Gagal mengambil lirik dari LRCLIB.' });
    }
  }
};
