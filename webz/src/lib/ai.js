// Claude client wrapper with structured outputs, refusal fallback, and cost tracking.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import config from '../config.js';
import { insert, all } from '../db.js';

let client;
const PRICE = { // USD per 1M tokens (input, output)
  'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5],
};

export function aiAvailable() {
  return config.ai.enabled && withinBudget();
}

export function monthSpendUsd() {
  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0);
  return all("SELECT COALESCE(SUM(amount_usd),0) s FROM costs WHERE kind='ai' AND created_at>=?", since.toISOString())[0].s;
}
export const withinBudget = () => monthSpendUsd() < config.autopilot.monthlyAiBudgetUsd;

/**
 * Ask Claude for JSON matching a zod schema. Returns the parsed object or throws.
 */
export async function generateStructured({ system, prompt, schema, maxTokens = 16000, ref = null }) {
  client ??= new Anthropic();
  const model = config.ai.model;
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: config.ai.effort, format: betaZodOutputFormat(schema) },
  };
  // Server-side refusal fallback on models that support it.
  if (/opus-5|sonnet-5-5|fable/.test(model)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  let response;
  try {
    response = await client.beta.messages.parse(params);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new Error('AI rate limited; will retry next cycle');
    if (e instanceof Anthropic.APIConnectionError) throw new Error('AI connection error; will retry next cycle');
    throw e;
  }
  const [pin, pout] = PRICE[model] || [4, 20];
  const usd = (response.usage.input_tokens * pin + response.usage.output_tokens * pout) / 1e6;
  insert('costs', { kind: 'ai', amount_usd: usd, ref });
  if (response.stop_reason === 'refusal') throw new Error('AI declined this request');
  if (response.stop_reason === 'max_tokens') throw new Error('AI output truncated');
  if (!response.parsed_output) throw new Error('AI output failed schema validation');
  return response.parsed_output;
}
