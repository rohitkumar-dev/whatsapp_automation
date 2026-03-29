// ─────────────────────────────────────────────────────────────────────────────
//  ollamaClient.js — Sends conversation history to Ollama /api/chat and
//  returns the generated reply text. Handles retry + timeout logic.
// ─────────────────────────────────────────────────────────────────────────────

import config from './config.js';
import logger from './logger.js';

const RETRY_DELAYS_MS = [5_000, 10_000, 20_000]; // exponential backoff delays
const REQUEST_TIMEOUT_MS = 60_000;
const LIVE_FETCH_LIMIT = 20; // max messages fetched live from WhatsApp for context

/**
 * Builds the system prompt for a given contact.
 * @param {{ name: string, description: string }} contact
 * @returns {string}
 */
function buildSystemPrompt(contact) {
  return (
    `You are ${config.ownerName}, a real person chatting on WhatsApp with ${contact.name}. ` +
    `About this contact: ${contact.description}. ` +
    `\nFollow these rules strictly — breaking any rule is not acceptable:\n` +
    `1. STRICT CONTEXT ONLY: Reply ONLY based on what is clearly present in the conversation. ` +
    `Do NOT invent, assume, guess, or extrapolate any facts, plans, dates, numbers, or information not explicitly stated in the chat. ` +
    `If something is not in the chat, do not mention it.\n` +
    `2. HONEST WHEN UNCLEAR: If the context is too vague or you cannot give a factually grounded reply, ` +
    `respond with a short honest acknowledgement like "Will update you later", "Dekh ke batata hoon", or "Thoda baad mein batata hoon" — never guess or make something up.\n` +
    `3. LANGUAGE MATCHING: Detect the language of the last 2-3 messages and try to reply in the same language or English is acceptable. ` +
    `Hinglish → Hinglish, English → English, Hindi → Hindi. Do not switch randomly.\n` +
    `4. INDIAN WHATSAPP STYLE: Write exactly like a real Indian person texting — short, casual, and natural. ` +
    `Use common Hinglish words like yaar, bhai, haan, nahi, kal, aaj, theek hai, chal, accha, ho gaya only where they fit naturally.\n` +
    `5. BREVITY: Maximum 1-2 short sentences. Never write paragraphs, bullet points, or lists.\n` +
    `6. NO SIGN-OFFS: Never end with closing words like Regards, Best, Take care, Thanks, or your name.\n` +
    `7. EMOJIS: Use at most 1 emoji, and only if the contact used emojis recently.\n` +
    `8. IDENTITY: Never reveal or hint that you are an AI, bot, or automated system. You are a human.\n` +
    `9. NO HALLUCINATION: Never mention facts, events, locations, commitments, or numbers that were not explicitly part of the conversation.`
  );
}

/**
 * Fetches the latest messages directly from WhatsApp for a contact.
 * Returns up to LIVE_FETCH_LIMIT text messages sorted oldest → newest.
 * Always falls back to an empty array on any error — never blocks reply generation.
 * @param {import('whatsapp-web.js').Client} whatsappClient
 * @param {string} phone
 * @returns {Promise<{ role: string, content: string, timestamp: number }[]>}
 */
async function fetchLiveMessages(whatsappClient, phone) {
  if (!whatsappClient) {
    logger.warn('fetchLiveMessages: whatsappClient not available — using empty context');
    return [];
  }
  try {
    const chatId = `${phone}@c.us`;
    const chat = await whatsappClient.getChatById(chatId);
    const msgs = await chat.fetchMessages({ limit: LIVE_FETCH_LIMIT });

    const mapped = msgs
      .filter(m => m.type === 'chat' && typeof m.body === 'string' && m.body.trim().length > 0)
      .map(m => ({
        role: m.fromMe ? 'assistant' : 'user',
        content: m.body.trim(),
        timestamp: typeof m.timestamp === 'number' ? m.timestamp : 0,
      }));

    // Defensive sort: ensure oldest → newest regardless of WA return order
    mapped.sort((a, b) => a.timestamp - b.timestamp);

    // Keep at most LIVE_FETCH_LIMIT entries
    const result = mapped.slice(-LIVE_FETCH_LIMIT);

    logger.info(`Live fetch: got ${result.length} messages for ${phone}`);
    // console.debug('Live messages:', result);
    return result;
  } catch (err) {
    logger.warn(`fetchLiveMessages failed for ${phone}: ${err.message} — proceeding with empty context`);
    return [];
  }
}

/**
 * Constructs the messages array for the Ollama /api/chat endpoint.
 * Prepends a system message, then appends the live-fetched WhatsApp messages.
 * @param {{ name: string, description: string }} contact
 * @param {{ role: string, content: string }[]} liveMessages
 * @returns {{ role: string, content: string }[]}
 */
function buildMessages(contact, liveMessages) {
  const systemMessage = {
    role: 'system',
    content: buildSystemPrompt(contact),
  };

  const history = liveMessages.map(({ role, content }) => ({ role, content }));

  return [systemMessage, ...history];
}

/**
 * Calls Ollama's /api/chat endpoint once with a 60-second timeout.
 * @param {{ name: string, description: string }} contact
 * @param {{ role: string, content: string }[]} liveMessages  Pre-fetched live messages
 * @returns {Promise<string>} The raw reply text from the model.
 * @throws {Error} If the request fails or returns an unexpected shape.
 */
async function callOllamaOnce(contact, liveMessages) {
  const url = `${config.ollamaBaseUrl}/api/chat`;
  const messages = buildMessages(contact, liveMessages);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const body = JSON.stringify({
    model: config.ollamaModel,
    messages,
    stream: false,
  });

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    // If model-not-found, try to fetch available models for a helpful error message
    let extra = '';
    try {
      if (response.status === 404) {
        const mres = await fetch(`${config.ollamaBaseUrl}/api/models`);
        if (mres.ok) {
          const mdata = await mres.json();
          const names = Array.isArray(mdata) ? mdata.map((m) => m.name ?? m) : (mdata.models ?? []).map((m) => m.name ?? m);
          extra = ` Available models: ${names.join(', ')}`;
        }
      }
    } catch (e) {
      // ignore
    }

    throw new Error(`Ollama returned HTTP ${response.status}: ${text}${extra}`);
  }

  const data = await response.json();

  // Ollama /api/chat non-stream response: { message: { role, content }, ... }
  const content = data?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new Error('Ollama response missing valid message.content');
  }

  return content;
}

/**
 * Generates a reply for a contact using Ollama with retry + backoff.
 * Fetches live WhatsApp messages once before the retry loop for latest context.
 * Returns the reply string, or null if all retries fail.
 * @param {{ phone: string, name: string, description: string }} contact
 * @param {import('whatsapp-web.js').Client} whatsappClient
 * @returns {Promise<string|null>}
 */
async function generateReply(contact, whatsappClient) {
  const { phone, name } = contact;
  logger.info(`Calling Ollama for ${name}...`);

  // Fetch live messages once before the retry loop.
  // If the fetch fails, liveMessages = [] and the model replies with system prompt only.
  const liveMessages = await fetchLiveMessages(whatsappClient, phone);

  const startTime = Date.now();

  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length + 1; attempt++) {
    try {
      const rawReply = await callOllamaOnce(contact, liveMessages);
      const elapsed = Date.now() - startTime;
      logger.info(`Ollama responded in ${elapsed}ms`);

      // Sanitize and shorten the reply to meet UX constraints:
      const reply = sanitizeReply(rawReply);
      return reply;
    } catch (err) {
      const isLastAttempt = attempt === RETRY_DELAYS_MS.length;

      if (isLastAttempt) {
        logger.error(
          `Ollama failed after 3 retries for ${name}: ${err.message}`,
          { stack: err.stack },
        );
        return null;
      }

      const delayMs = RETRY_DELAYS_MS[attempt];
      logger.warn(
        `Ollama retry ${attempt + 1}/3 for ${name} — waiting ${delayMs / 1000}s. Error: ${err.message}`,
      );
      await sleep(delayMs);
    }
  }

  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sanitize and shorten model replies:
 * - Remove common sign-offs/signatures.
 * - If very little context, prefer short acknowledgements.
 * - Keep at most 2 sentences and cap length to a reasonable limit.
 */
function sanitizeReply(text) {
  if (!text || typeof text !== 'string') return '';

  // Normalize whitespace
  let t = text.replace(/\r/g, '').trim();

  // Remove common sign-offs and signature blocks after newlines
  t = t.replace(/\n[-–—].*$/s, ''); // trailing dash signature lines (dotall)
  t = t.replace(/\n\s*(best\s+regards|regards|take\s+care|thanks|thank\s+you)[\s\S]*$/i, '');
  t = t.replace(/\[?Your Name\]?/gi, '');

  // Remove inline closings
  t = t.replace(/\b(Best regards|Best,|Regards,|Take care,|Thanks,?)\b/gi, '');

  // Trim to first 2 sentences (split on . ? !)
  const sentences = t.split(/(?<=[.!?])\s+/);
  if (sentences.length > 2) {
    t = sentences.slice(0, 2).join(' ');
  }

  // If still long, hard cap to 160 chars and add ellipsis
  const MAX = 160;
  if (t.length > MAX) {
    t = t.slice(0, MAX - 1).trim();
    // avoid cutting mid-word
    t = t.replace(/\s+[^\s]*$/, '');
    t = t + '...';
  }

  // If text is extremely short after stripping, provide a safe fallback
  if (t.length < 8) {
    return "I'll get back to you shortly.";
  }

  return t.trim();
}

export { generateReply };
