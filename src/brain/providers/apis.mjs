// API-key mode: the owner's own key, through each provider's official SDK. Streams text deltas.
import { readFileSync } from 'node:fs';

const mime = f => (/\.jpe?g$/i.test(f) ? 'image/jpeg' : 'image/png');
const b64 = f => readFileSync(f).toString('base64');
const clients = {};
async function client(provider, key) {
  const k = provider + ':' + key.slice(-6);
  if (!clients[k]) {
    if (provider === 'claude') {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      clients[k] = new Anthropic({ apiKey: key });
    } else if (provider === 'chatgpt') {
      const { default: OpenAI } = await import('openai');
      clients[k] = new OpenAI({ apiKey: key });
    } else {
      const { GoogleGenAI } = await import('@google/genai');
      clients[k] = new GoogleGenAI({ apiKey: key });
    }
  }
  return clients[k];
}

async function claude(c, { model, effort }, prompt, { onDelta, signal, images = [] }) {
  const content = images.length
    ? [...images.map(f => ({ type: 'image', source: { type: 'base64', media_type: mime(f), data: b64(f) } })), { type: 'text', text: prompt }]
    : prompt;
  const stream = c.messages.stream({
    model, max_tokens: 64000,
    ...(effort ? { output_config: { effort } } : {}),
    messages: [{ role: 'user', content }],
  }, { signal });
  stream.on('text', d => onDelta?.(d));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined this request');
  return msg.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

async function chatgpt(c, { model }, prompt, { onDelta, signal, images = [] }) {
  const input = images.length
    ? [{ role: 'user', content: [...images.map(f => ({ type: 'input_image', image_url: `data:${mime(f)};base64,${b64(f)}` })), { type: 'input_text', text: prompt }] }]
    : prompt;
  const stream = await c.responses.create({ model, input, stream: true }, { signal });
  let text = '';
  for await (const ev of stream) {
    if (ev.type === 'response.output_text.delta') { text += ev.delta; onDelta?.(ev.delta); }
    if (ev.type === 'response.failed' || ev.type === 'error') throw new Error(ev.response?.error?.message || ev.message || 'ChatGPT failed');
  }
  return text.trim();
}

async function gemini(c, { model }, prompt, { onDelta, signal, images = [] }) {
  const parts = [...images.map(f => ({ inlineData: { mimeType: mime(f), data: b64(f) } })), { text: prompt }];
  const res = await c.models.generateContentStream({ model, contents: [{ role: 'user', parts }], config: { abortSignal: signal } });
  let text = '';
  for await (const chunk of res) { const d = chunk.text || ''; if (d) { text += d; onDelta?.(d); } }
  return text.trim();
}

const CALL = { claude, chatgpt, gemini };

export async function apiAsk(provider, key, spec, prompt, { timeoutMs = 180000, signal, ...opts } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new Error(`${provider} timeout`)), timeoutMs);
  signal?.addEventListener('abort', () => ctl.abort(new Error('cancelled')), { once: true });
  try { return await CALL[provider](await client(provider, key), spec, prompt, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}
