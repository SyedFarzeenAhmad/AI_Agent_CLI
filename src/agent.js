import { GoogleGenAI } from '@google/genai';
import chalk from 'chalk';
import ora from 'ora';
import { runTool, TOOLS } from './tools/index.js';
import { buildSystemPrompt } from './systemPrompt.js';
import { renderStep, renderObserve, renderDrift, parseStep } from './render.js';

const MAX_LOOP_ITERATIONS = 25;
const MAX_INVALID_JSON_RETRIES = 3;
const MAX_API_RETRIES = 3;
const MAX_OBSERVATION_CHARS = 8000;
const RETRYABLE_API_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    step: {
      type: 'string',
      enum: ['START', 'THINK', 'TOOL', 'OBSERVE', 'OUTPUT'],
    },
    content: { type: 'string' },
    tool_name: { type: 'string', enum: Object.keys(TOOLS) },
    tool_args: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        url: { type: 'string' },
        mode: { type: 'string' },
        cmd: { type: 'string' },
      },
    },
  },
  required: ['step', 'content'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractJsonObject(raw) {
  if (typeof raw !== 'string') return null;
  let t = raw.trim();
  if (t.startsWith('```')) t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  t = t.replace(/^\uFEFF/, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || start > end) return null;
  return t.slice(start, end + 1).trim();
}

function stopSpinner(spinner) {
  if (spinner && spinner.isSpinning) spinner.stop();
}

function getApiStatus(err) {
  const status = err?.status ?? err?.response?.status;
  if (typeof status === 'number') return status;
  if (typeof status === 'string' && /^\d+$/.test(status)) return Number(status);
  const match = String(err?.message ?? err).match(/\b(?:status|HTTP)\s*:?\s*(\d{3})\b/i);
  return match ? Number(match[1]) : undefined;
}

function isRetryableApiError(err) {
  const status = getApiStatus(err);
  if (typeof status === 'number') return RETRYABLE_API_STATUSES.has(status);
  if (['ECONNRESET', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND'].includes(err?.code)) return true;
  const message = String(err?.message ?? err).toLowerCase();
  return message.includes('fetch failed') || message.includes('network') || message.includes('timeout') || message.includes('socket');
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch (err) {
    return JSON.stringify({ error: `tool result was not JSON-serializable: ${err.message ?? err}` });
  }
}

function observationMessage(result) {
  let payload = safeStringify({ step: 'OBSERVE', content: result });
  if (payload.length > MAX_OBSERVATION_CHARS) {
    payload = safeStringify({
      step: 'OBSERVE',
      content: { truncated: true, text: safeStringify(result).slice(0, MAX_OBSERVATION_CHARS - 200) },
    });
  }
  return { role: 'user', parts: [{ text: `[OBSERVATION] ${payload}` }] };
}

export class Agent {
  constructor({ apiKey, model }) {
    this.ai = new GoogleGenAI({ apiKey });
    this.model = model;
    this.systemInstruction = buildSystemPrompt();
    this.history = [];
  }

  reset() {
    this.history = [];
  }

  async _callModel(contents) {
    let attempt = 0;
    let lastErr;

    while (attempt <= MAX_API_RETRIES) {
      try {
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('API request timed out')), 120000));
        const res = await Promise.race([
          this.ai.models.generateContent({
            model: this.model,
            contents,
            config: {
              systemInstruction: this.systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: RESPONSE_SCHEMA,
              temperature: 0.3,
              maxOutputTokens: 8192,
            },
          }),
          timeoutPromise
        ]);

        let text = res.text ?? res.response?.text?.() ?? '';
        if (typeof text === 'function') text = text();
        if (!text || text.length === 0) throw new Error('Model returned an empty response');
        return text;
      } catch (err) {
        lastErr = err;
        console.error(chalk.red(`\n[DEBUG] API attempt ${attempt + 1} failed: ${err.message}`));
        if (!isRetryableApiError(err) || attempt >= MAX_API_RETRIES) break;
        attempt++;
        const status = getApiStatus(err);
        const wait = status === 429 ? 2000 * attempt + Math.random() * 500 : 400 * Math.pow(2, attempt);
        await sleep(wait);
      }
    }
    throw new Error(`Gemini API failed: ${lastErr?.message ?? String(lastErr)}`);
  }

  async run(userPrompt) {
    const local = [...this.history, { role: 'user', parts: [{ text: userPrompt }] }];
    let invalidJsonRetries = 0;
    let consecutiveThinks = 0;

    for (let i = 0; i < MAX_LOOP_ITERATIONS; i++) {
      let spinner;
      try {
        spinner = ora({ text: 'thinking...', color: 'cyan' }).start();
        const raw = await this._callModel(local);
        stopSpinner(spinner);

        let parsed;
        try {
          const jsonText = extractJsonObject(raw);
          if (!jsonText) throw new Error('Missing JSON object');
          parsed = JSON.parse(jsonText);
          if (!parsed || typeof parsed !== 'object' || typeof parsed.step !== 'string') {
            throw new Error('Invalid schema');
          }
        } catch (err) {
          invalidJsonRetries++;
          if (invalidJsonRetries >= MAX_INVALID_JSON_RETRIES) {
            this.history = local;
            return chalk.red('Error: model produced invalid JSON 3 times in a row. Aborting.');
          }
          local.push({ role: 'model', parts: [{ text: raw }] });
          local.push({
            role: 'user',
            parts: [{ text: JSON.stringify({ step: 'OBSERVE', content: 'Critical Error: Output was not valid JSON.' }) }],
          });
          continue;
        }
        invalidJsonRetries = 0;

        local.push({ role: 'model', parts: [{ text: JSON.stringify(parsed) }] });
        renderStep(parsed);

        if (parsed.step === 'OUTPUT') {
          this.history = local;
          return parsed.content || 'Task completed.';
        }

        if (parsed.step === 'THINK' || parsed.step === 'START') {
          consecutiveThinks++;
          if (consecutiveThinks >= 3) {
            local.push(observationMessage('You have planned enough. Your very next step MUST be a TOOL call or an OUTPUT.'));
          } else {
            local.push(observationMessage('Acknowledged. Please proceed with a TOOL call or an OUTPUT.'));
          }
          continue;
        }

        consecutiveThinks = 0;

        if (parsed.step === 'TOOL') {
          if (!parsed.tool_name) {
            local.push(observationMessage({ error: 'tool_name is required when step=TOOL' }));
            continue;
          }

          let result;
          try {
            result = await runTool(parsed.tool_name, parsed.tool_args ?? {});
          } catch (err) {
            result = { error: `tool threw: ${err.message ?? err}` };
          }

          if (result && typeof result === 'object' && 'error' in result) {
            renderDrift(parsed.tool_name, parsed.tool_args, result.error);
          } else {
            renderObserve(result);
          }

          local.push(observationMessage(result));
          continue;
        }
      } catch (err) {
        stopSpinner(spinner);
        this.history = local;
        return chalk.red(`Error: ${err.message ?? err}`);
      } finally {
        stopSpinner(spinner);
      }
    }

    this.history = local;
    return chalk.red(`Error: hit hard cap of ${MAX_LOOP_ITERATIONS} loop iterations.`);
  }
}
