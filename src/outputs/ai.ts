// The AI provider: any OpenAI-compatible /chat/completions endpoint, over plain fetch. Used only to
// write report summaries (CLAUDE.md hard rule 5); every number it writes is checked afterwards.
import { fail, type FetchLike, type TestResult } from '../connections/types.js';

export interface AiConfig {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AiPreset {
  label: string;
  baseUrl: string;
  model: string;
  keyUrl: string | null;
  needsKey: boolean;
}

// Default models are suggestions; the user can type any model their provider offers.
export const AI_PRESETS: Record<string, AiPreset> = {
  groq: { label: 'Groq (free tier)', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys', needsKey: true },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys', needsKey: true },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct', keyUrl: 'https://openrouter.ai/keys', needsKey: true },
  ollama: { label: 'Ollama (your own machine)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1', keyUrl: null, needsKey: false },
  other: { label: 'Other (OpenAI-compatible)', baseUrl: '', model: '', keyUrl: null, needsKey: false },
};

interface CompletionBody {
  choices?: { message?: { content?: string } }[];
  error?: { message?: string; code?: string | number; type?: string } | string;
}

/** Maps an HTTP status and error body to a catalogue result, or null when it isn't one we know. */
export function mapAiError(status: number, body: CompletionBody): TestResult | null {
  const e = typeof body.error === 'string' ? { message: body.error } : body.error ?? {};
  const text = `${e.message ?? ''} ${e.code ?? ''} ${e.type ?? ''}`.toLowerCase();
  if (status === 401 || status === 403 || text.includes('invalid_api_key') || text.includes('invalid api key')) return fail('ai_invalid_key');
  if (status === 404 || text.includes('model_not_found') || text.includes('does not exist') || text.includes('decommissioned')) return fail('ai_model_missing');
  if (status === 402 || status === 429 || text.includes('quota') || text.includes('insufficient') || text.includes('rate limit')) return fail('ai_quota');
  return null;
}

export type AiResult = { ok: true; text: string } | { ok: false; result: TestResult };

/** One chat completion. Known failures come back as catalogue results; anything else throws. */
export async function complete(cfg: AiConfig, system: string, user: string, fetchImpl: FetchLike): Promise<AiResult> {
  const res = await fetchImpl(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.2,
      max_tokens: 700,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  let body: CompletionBody = {};
  try {
    body = (await res.json()) as CompletionBody;
  } catch {
    body = {};
  }
  if (!res.ok || body.error) {
    const mapped = mapAiError(res.status, body);
    if (mapped) return { ok: false, result: mapped };
    throw new Error(`AI provider returned HTTP ${res.status}`);
  }
  const text = body.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('AI provider returned no text');
  return { ok: true, text };
}

export async function testAi(cfg: AiConfig, fetchImpl: FetchLike): Promise<TestResult> {
  if (!cfg.baseUrl || !cfg.model) return fail('ai_model_missing');
  const r = await complete(cfg, 'Reply with the single word OK.', 'Reply with OK.', fetchImpl);
  if (!r.ok) return r.result;
  const label = AI_PRESETS[cfg.provider]?.label ?? 'your AI provider';
  return { ok: true, summary: `Connected to ${label}, model ${cfg.model}.`, details: { provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model } };
}
