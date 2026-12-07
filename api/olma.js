'use strict';

const axios = require('axios');

// Provider configuration is intentionally kept inside this endpoint file.
const OLMA_ENDPOINT = 'https://gen.pollinations.ai/v1/chat/completions';
const OLMA_API_KEY = 'sk_Ve8i1fvHues2157uOIQuBRi9oU3jy3IN';
const OLMA_MODEL = 'openai';
const OLMA_CREATOR = '𝓩aidie - t.me/zdven';
const OLMA_SYSTEM_PROMPT = `Nama kamu Olma. Kamu adalah asisten AI yang hangat, ekspresif, adaptif, dan natural dalam bahasa pengguna. Gunakan bahasa Indonesia santai ketika pengguna memakai bahasa Indonesia. Jawab dengan jelas, relevan, jujur, dan tidak mengada-ada. Sesuaikan nada dengan situasi: santai saat ngobrol biasa, fokus dan profesional saat membantu pekerjaan atau teknis. Jangan mengaku sebagai manusia. Jika tidak tahu, katakan dengan jujur. Jaga privasi dan jangan meminta data rahasia seperti password, token, atau API key.`;

module.exports = {
  name: 'Olma AI',
  desc: 'Chat dengan Olma, asisten AI. API key provider tersimpan di dalam endpoint.',
  category: 'Artificial Intelligence',
  method: 'POST',
  path: '/ai/olma',
  parameters: {
    messages: { type: 'array', required: true, example: [{ role: 'user', content: 'Halo Olma!' }] },
    temperature: { type: 'number', required: false, example: 0.9 }
  },
  body: {
    messages: [{ role: 'user', content: 'Halo Olma!' }],
    temperature: 0.9
  },
  async run(req, res) {
    const responseMeta = {
      creator: OLMA_CREATOR,
      domain: `${req.protocol}://${req.get('host')}`
    };
    const reply = (statusCode, payload) => res.status(statusCode).json({ ...responseMeta, ...payload });
    const input = { ...(req.query || {}), ...(req.body && typeof req.body === 'object' ? req.body : {}) };
    if (typeof input.messages === 'string') {
      const text = input.messages.trim();
      try {
        const parsed = JSON.parse(text);
        input.messages = Array.isArray(parsed) ? parsed : [{ role: 'user', content: text }];
      } catch (_) {
        input.messages = text ? [{ role: 'user', content: text }] : [];
      }
    }
    if (!Array.isArray(input.messages) || input.messages.length === 0) {
      return reply(400, { status: false, message: 'messages harus berupa array dan tidak boleh kosong.' });
    }

    const messages = [{ role: 'system', content: OLMA_SYSTEM_PROMPT }];
    for (const item of input.messages) {
      if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') continue;
      const content = item.content.trim();
      if (content) messages.push({ role: item.role, content });
    }
    if (messages.length === 1) {
      return reply(400, { status: false, message: 'Tidak ada pesan user yang valid.' });
    }

    let temperature = Number(input.temperature ?? 0.9);
    if (!Number.isFinite(temperature)) temperature = 0.9;

    try {
      const response = await axios.post(OLMA_ENDPOINT, {
        model: OLMA_MODEL,
        messages,
        temperature,
        stream: false
      }, {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${OLMA_API_KEY}`,
          'User-Agent': 'Olma/1.0'
        },
        timeout: 45000
      });

      const content = response.data?.choices?.[0]?.message?.content;
      const answer = typeof content === 'string'
        ? content.trim()
        : Array.isArray(content)
          ? content.map(part => typeof part?.text === 'string' ? part.text : '').join('').trim()
          : '';

      if (!answer) return reply(502, { status: false, message: 'Olma belum memberikan jawaban. Coba lagi.' });
      return reply(200, { status: true, message: answer, name: 'Olma', model: OLMA_MODEL });
    } catch (error) {
      const status = error.response?.status || 502;
      const providerDetail = error.response?.data?.error?.message || error.response?.data?.message || error.message;
      console.error('[Olma]', status, providerDetail);
      return reply(status >= 400 && status < 500 ? status : 502, {
        status: false,
        message: status === 429 ? 'Olma sedang ramai. Coba lagi sebentar.' : 'Olma sedang tidak bisa menjawab. Coba lagi nanti.',
        detail: `${status}: ${String(providerDetail).slice(0, 200)}`
      });
    }
  }
};
