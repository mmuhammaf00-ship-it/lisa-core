// Local models through Ollama's native API: token streaming, keep-alive, model discovery.
const BASE = process.env.LISA_OLLAMA_URL || 'http://127.0.0.1:11434';

export async function ollamaModels(timeoutMs = 1500) {
  try {
    const r = await fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return [];
    const body = await r.json();
    return (body.models || []).map(m => m.name);
  } catch { return []; }
}

// Streams text deltas to onDelta; resolves with the full text.
export async function ollamaChat({ model, system, messages, onDelta, signal, temperature = 0.4, maxTokens = 600, keepAlive = '30m', format }) {
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      keep_alive: keepAlive,
      ...(format ? { format } : {}),
      options: { temperature, num_predict: maxTokens },
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  });
  if (!res.ok) throw new Error(`ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line);
      const piece = ev.message?.content || '';
      if (piece) { full += piece; onDelta?.(piece); }
    }
  }
  return full;
}

export async function ollamaWarm(model) {
  try {
    await fetch(`${BASE}/api/generate`, { method: 'POST', body: JSON.stringify({ model, prompt: '', keep_alive: '30m' }), signal: AbortSignal.timeout(60000) });
  } catch { /* optional */ }
}
