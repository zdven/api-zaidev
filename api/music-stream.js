'use strict';
const { Innertube } = require('youtubei.js');

let clientPromise;
function getClient() {
  if (!clientPromise) clientPromise = Innertube.create({ retrieve_player: true });
  return clientPromise;
}
module.exports = {
  name: 'Music Stream', desc: 'Resolve direct audio stream dari video YouTube dengan pemilihan kualitas seperti Avora.',
  category: 'Music', method: 'GET', path: '/music/stream',
  parameters: {
    url: { type: 'string', required: false, example: 'https://www.youtube.com/watch?v=VIDEO_ID' },
    id: { type: 'string', required: false, example: 'VIDEO_ID' },
    quality: { type: 'string', required: false, example: 'high', selection: ['low', 'medium', 'high'] }
  },
  async run(req, res) {
    const meta = { creator: '𝓩aidie - t.me/zdven', domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, data) => res.status(code).json({ ...meta, ...data });
    const raw = String(req.query.url || req.query.id || '').trim();
    const id = raw.match(/[?&]v=([^&]+)/)?.[1] || raw.match(/youtu\.be\/([^?&/]+)/)?.[1] || raw;
    if (!/^[\w-]{11}$/.test(id)) return reply(400, { status: false, message: 'url atau id YouTube tidak valid.' });
    const quality = String(req.query.quality || 'high').toLowerCase();
    if (!['low', 'medium', 'high'].includes(quality)) return reply(400, { status: false, message: 'quality harus low, medium, atau high.' });
    try {
      const yt = await getClient();
      const info = await yt.getInfo(id);
      const formats = info.streaming_data?.adaptive_formats || [];
      const audio = formats.filter(f => f.mime_type?.startsWith('audio/') || f.mimeType?.startsWith('audio/'));
      if (!audio.length) return reply(404, { status: false, message: 'Audio stream tidak ditemukan.' });
      const bitrate = f => Number(f.bitrate || f.average_bitrate || 0);
      const mime = f => String(f.mime_type || f.mimeType || '');
      const m4a = audio.filter(f => /audio\/mp4/i.test(mime(f)));
      const opus = audio.filter(f => /audio\/webm/i.test(mime(f)));
      let chosen;
      if (quality === 'low') chosen = audio.reduce((a,b) => bitrate(a) < bitrate(b) ? a : b);
      else if (quality === 'medium') {
        const candidates = audio.filter(f => bitrate(f) >= 90000 && bitrate(f) <= 180000);
        chosen = candidates.sort((a,b) => Math.abs(bitrate(a)-128000)-Math.abs(bitrate(b)-128000))[0] || audio[Math.floor(audio.length/2)];
      } else chosen = (m4a.length ? m4a : audio).reduce((a,b) => bitrate(a) > bitrate(b) ? a : b);
      let streamUrl = chosen.decipher ? await chosen.decipher(yt.session.player) : chosen.url;
      if (!streamUrl && chosen.url) streamUrl = chosen.url;
      if (!streamUrl) return reply(502, { status: false, message: 'URL stream tidak dapat di-resolve oleh extractor.' });
      return reply(200, { status: true, result: {
        id, title: info.basic_info?.title || '', artist: info.basic_info?.author || '',
        quality, bitrate: bitrate(chosen), mimeType: mime(chosen).split(';')[0],
        url: streamUrl, expiresIn: 'URL sementara; resolve ulang jika kedaluwarsa'
      }});
    } catch (e) {
      console.error('[Music Stream]', e.message);
      return reply(502, { status: false, message: 'Gagal mengambil stream. Video mungkin dibatasi atau extractor perlu diperbarui.' });
    }
  }
};
