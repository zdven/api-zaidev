'use strict';

const axios = require('axios');
const crypto = require('crypto');

const BASE_URL = 'https://amfinder.web.id';
const HANDSHAKE = `${BASE_URL}/api/v/7f91a2e4`;
const CREATOR = '𝓩aidie - t.me/zdven';
const HEADERS = {
  'Content-Type': 'application/json',
  Accept: '*/*',
  'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  Origin: BASE_URL,
  Referer: `${BASE_URL}/preset/tiktok/ZSbQn3Sys`,
  'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
  'sec-ch-ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
  'sec-ch-ua-mobile': '?1',
  'sec-ch-ua-platform': '"Android"'
};

function getEnvPayload() {
  return {
    c: -787480068, sw: 360, sh: 806, cd: 24, dpr: 2,
    tz: 'Asia/Jakarta', tzo: -420, hc: 8, mtp: 2, w: true, d: true
  };
}

function computeBsig(cid, salt, env) {
  const raw = `${cid}|${salt}|${env.c}|${env.sw}x${env.sh}|${env.cd}|${env.tz}|${env.tzo}|${env.hc}`;
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

async function computeProof(saltHex, messageStr, rounds) {
  const saltBuffer = Buffer.from(saltHex, 'hex');
  const key = await crypto.webcrypto.subtle.importKey(
    'raw', saltBuffer, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  let data = new TextEncoder().encode(messageStr);
  const actualRounds = Math.max(1, Math.min(100000, Math.floor(Number(rounds) || 1)));
  for (let i = 0; i < actualRounds; i++) {
    data = new Uint8Array(await crypto.webcrypto.subtle.sign('HMAC', key, data));
  }
  return Buffer.from(data).toString('hex');
}

async function getHandshakeToken() {
  const did = crypto.randomUUID();
  const env = getEnvPayload();
  const challengeRes = await axios.post(HANDSHAKE, { did }, { headers: HEADERS, timeout: 30000 });
  const { cid, salt, ts, rounds } = challengeRes.data || {};
  if (!cid || !salt || !ts) throw new Error(`Challenge tidak lengkap: ${JSON.stringify(challengeRes.data)}`);

  const bsig = computeBsig(cid, salt, env);
  const proof = await computeProof(salt, `${cid}|${did}|${ts}|${bsig}`, rounds);
  const verifyRes = await axios.post(HANDSHAKE, {
    cid, did, ts, proof, bsig, env, score: 0, reasons: []
  }, { headers: HEADERS, timeout: 30000 });

  const token = verifyRes.data?.token;
  if (!token) throw new Error(`Gagal mendapatkan token: ${JSON.stringify(verifyRes.data)}`);
  return token;
}

function parseSseData(rawData, isUrl) {
  let candidates = [];
  let finalJson = null;
  for (const block of rawData.replace(/\r\n/g, '\n').split('\n\n')) {
    let eventName = 'message';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) continue;
    const raw = dataLines.join('\n');
    let parsed = raw;
    try { parsed = JSON.parse(raw); } catch (_) {}
    if (eventName === 'candidates' && Array.isArray(parsed?.items)) candidates = parsed.items;
    else if (eventName === 'result') finalJson = parsed;
    else if (eventName === 'message' && parsed && typeof parsed === 'object') {
      if (parsed.type === 'candidates' && Array.isArray(parsed.items)) candidates = parsed.items;
      if (parsed.type === 'result') finalJson = parsed.data ?? parsed;
    }
  }
  if (finalJson && typeof finalJson === 'object') {
    return isUrl ? finalJson : (candidates.length ? { query: candidates, total: candidates.length, items: candidates } : finalJson);
  }
  return !isUrl && candidates.length ? { total: candidates.length, items: candidates } : null;
}

async function requestSse(url) {
  const response = await axios.get(url, {
    responseType: 'text',
    transformResponse: [data => data],
    headers: { ...HEADERS, Accept: 'text/event-stream' },
    timeout: 65000
  });
  return typeof response.data === 'string' ? response.data : String(response.data ?? '');
}

module.exports = {
  name: 'Alight Motion Preset Finder',
  desc: 'Cari preset Alight Motion berdasarkan kata kunci atau ambil detail preset dari URL TikTok/YouTube.',
  category: 'Alight Motion',
  method: 'GET',
  path: '/alight/presetfinder',
  parameters: {
    q: { type: 'string', required: false, example: 'velocity shake' },
    url: { type: 'string', required: false, example: 'https://vt.tiktok.com/ZSbQn3Sys/' }
  },
  async run(req, res) {
    const meta = { creator: CREATOR, domain: `${req.protocol}://${req.get('host')}` };
    const reply = (code, payload) => res.status(code).json({ ...meta, ...payload });
    const input = String(req.query.url || req.query.q || req.query.query || '').trim();
    if (!input) {
      return reply(400, { status: false, message: 'Parameter q atau url wajib diisi.' });
    }

    const isUrl = /^https?:\/\//i.test(input);
    if (isUrl) {
      try {
        const parsed = new URL(input);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
      } catch (_) {
        return reply(400, { status: false, message: 'URL tidak valid.' });
      }
    }

    try {
      const token = await getHandshakeToken();
      const queryUrl = isUrl
        ? `${BASE_URL}/api/find?url=${encodeURIComponent(input)}&bat=46&chg=0&t=${encodeURIComponent(token)}`
        : `${BASE_URL}/api/search?mode=pick&q=${encodeURIComponent(input)}&t=${encodeURIComponent(token)}`;
      const rawData = await requestSse(queryUrl);
      const result = parseSseData(rawData, isUrl);

      if (!result) {
        return reply(502, {
          status: false,
          message: 'Gagal memparsing hasil preset finder.',
          raw: rawData.slice(0, 1000)
        });
      }

      return reply(200, {
        status: true,
        message: isUrl ? 'Preset berhasil ditemukan.' : 'Pencarian preset berhasil.',
        type: isUrl ? 'url' : 'search',
        query: isUrl ? undefined : input,
        result
      });
    } catch (error) {
      const upstreamStatus = error.response?.status;
      console.error('[Alight Motion Preset Finder]', upstreamStatus || error.message);
      return reply(upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 600 ? upstreamStatus : 502, {
        status: false,
        message: error.response?.data?.message || error.message || 'Preset finder gagal diproses.'
      });
    }
  }
};
