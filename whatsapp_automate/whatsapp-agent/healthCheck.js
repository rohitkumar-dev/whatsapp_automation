// ─────────────────────────────────────────────────────────────────────────────
//  healthCheck.js — Validates Ollama availability and model presence before
//  the WhatsApp client is started. Exits with code 1 on any failure.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'fs';
import path from 'path';
import config from './config.js';
import logger from './logger.js';

/**
 * Runs all startup health checks.
 * - Creates the logs/ directory if missing.
 * - Confirms Ollama is reachable at /api/tags.
 * - Confirms the configured model exists in Ollama.
 * Calls process.exit(1) if any check fails.
 */
async function runHealthChecks() {
  // ── 1. Ensure logs/ directory exists ─────────────────────────────────────
  const logsDir = path.resolve('logs');
  fs.mkdirSync(logsDir, { recursive: true });

  // ── 2. Query Ollama for available models ──────────────────────────────────
  // Prefer `/api/models` (returns an array), fall back to `/api/tags` if needed.
  const modelsUrl = `${config.ollamaBaseUrl}/api/models`;
  const tagsUrl = `${config.ollamaBaseUrl}/api/tags`;
  let modelsList = [];

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    const response = await fetch(modelsUrl, { signal: controller.signal });
    clearTimeout(timeout);

    if (response.ok) {
      const data = await response.json();
      // data may be an array or an object with { models: [...] }
      if (Array.isArray(data)) modelsList = data.map((m) => (m?.name ?? m));
      else if (Array.isArray(data.models)) modelsList = data.models.map((m) => m.name ?? m);
    } else {
      // try tags endpoint as fallback
      const controller2 = new AbortController();
      const timeout2 = setTimeout(() => controller2.abort(), 10_000);
      const r2 = await fetch(tagsUrl, { signal: controller2.signal }).catch(() => null);
      clearTimeout(timeout2);
      if (r2 && r2.ok) {
        const td = await r2.json();
        modelsList = (td.models ?? []).map((m) => m.name ?? m);
      } else {
        throw new Error(`Ollama API unavailable at ${modelsUrl} and fallback ${tagsUrl}`);
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      logger.error('Ollama is not running. Please start Ollama and try again. (Request timed out after 10s)');
    } else {
      logger.error(`Ollama is not running or API unreachable. Detail: ${err.message}`);
    }
    process.exit(1);
  }

  // ── 3. Verify the configured model exists ─────────────────────────────────
  const modelExists = modelsList.some((name) => name === config.ollamaModel || name?.startsWith(config.ollamaModel));

  if (!modelExists) {
    logger.error(`Model '${config.ollamaModel}' not found in Ollama. Available models: ${modelsList.join(', ')}`);
    logger.error(`If needed, run: ollama pull ${config.ollamaModel}`);
    process.exit(1);
  }

  logger.info('All health checks passed. Starting WhatsApp client...');
}

export default runHealthChecks;
