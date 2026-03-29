// ─────────────────────────────────────────────────────────────────────────────
//  index.js — Main entry point. Wires together all modules, initialises the
//  WhatsApp client, and registers all event listeners.
// ─────────────────────────────────────────────────────────────────────────────

// whatsapp-web.js and qrcode-terminal are CommonJS packages — use default import
import wwjs from 'whatsapp-web.js';
import qrcodeTerminal from 'qrcode-terminal';

import config from './config.js';
import logger from './logger.js';
import runHealthChecks from './healthCheck.js';
import { initStore } from './messageStore.js';
import { init as initScheduler, onIncomingMessage, onOutgoingMessage } from './replyScheduler.js';

const { Client, LocalAuth } = wwjs;

// ── Build a fast-lookup Set from the whitelist ────────────────────────────────
const allowedPhones = new Set(config.allowedContacts.map((c) => c.phone));

// ── App start time — messages older than this epoch-second are ignored ────────
// Prevents the bot from acting on pending/cached messages that arrived while
// the app was stopped. Only messages received AFTER this moment are processed.
const APP_START_TIME = Math.floor(Date.now() / 1000);

// ── Utility: normalize phone from a WhatsApp contact ID ───────────────────
// Returns a standardized phone string (digits only, no +). For Indian 10-digit
// numbers, prefix with '91'. If no sensible digits found, returns null.
function normalizePhone(contactId) {
  if (!contactId || typeof contactId !== 'string') return null;

  // Quick group detection
  if (contactId.includes('@g.us')) return null;

  // Extract leading digits before the @ if possible
  const m = contactId.match(/^([0-9]+)@/);
  let digits = m ? m[1] : null;

  // Fallback: find any long digit sequence in the id
  if (!digits) {
    const any = contactId.match(/([0-9]{6,15})/);
    digits = any ? any[1] : null;
  }

  if (!digits) return null;

  // Normalize: remove leading zeros
  digits = digits.replace(/^0+/, '');

  // If 10 digits assume Indian local number, prefix 91
  if (digits.length === 10) {
    return `91${digits}`;
  }

  // If already starts with country code 91 and length 12, accept
  if (digits.length === 12 && digits.startsWith('91')) return digits;

  // If digits length within reasonable phone bounds (11-15), return as-is
  if (digits.length >= 11 && digits.length <= 15) return digits;

  // Otherwise, cannot normalize
  return null;
}

function isGroupId(contactId) {
  return typeof contactId === 'string' && contactId.endsWith('@g.us');
}

// ── Shared phone resolution helper ────────────────────────────────────────────
// Resolves any WhatsApp contact ID (including @lid) to a whitelisted phone
// string by trying normalizePhone, then getContactById, then fuzzy last-10 match.
async function resolveWhitelistedPhone(contactId) {
  let phone = normalizePhone(contactId);

  if (!phone || !allowedPhones.has(phone)) {
    try {
      const contactObj = await client.getContactById(contactId);
      if (contactObj) {
        logger.debug(`contactObj for ${contactId}: id=${JSON.stringify(contactObj.id)}`);
        const cid = contactObj.id?.user ?? contactObj.id?._serialized ?? contactObj.id;
        const digits = typeof cid === 'string'
          ? (cid.match(/^([0-9]+)@/)?.[1] ?? cid.match(/([0-9]{6,15})/)?.[1])
          : null;
        if (digits) {
          phone = digits.length === 10 ? `91${digits}` : digits;
        }
      }
    } catch (err) {
      logger.debug(`contact lookup failed for ${contactId}: ${err.message}`);
    }
  }

  if (!phone || !allowedPhones.has(phone)) {
    if (phone) {
      const last10 = phone.slice(-10);
      const fuzzy = config.allowedContacts.find((c) => c.phone.endsWith(last10));
      if (fuzzy) {
        logger.debug(`Fuzzy-match: ${phone} -> ${fuzzy.phone} (last10=${last10})`);
        phone = fuzzy.phone;
      }
    }
  }

  return phone && allowedPhones.has(phone) ? phone : null;
}

// ── WhatsApp client setup ─────────────────────────────────────────────────────
const client = new Client({
  authStrategy: new LocalAuth({
    clientId: config.sessionName,
    dataPath: './.wwebjs_auth',
  }),
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--no-first-run',
      '--disable-gpu',
    ],
  },
});

// ── Session / lifecycle events ────────────────────────────────────────────────

client.on('qr', (qr) => {
  logger.info('QR code displayed — scan with WhatsApp to log in');
  qrcodeTerminal.generate(qr, { small: true });
});

client.on('authenticated', () => {
  logger.info('WhatsApp session authenticated');
});

client.on('auth_failure', (detail) => {
  logger.error(`WhatsApp auth_failure: ${detail}`);
});

client.on('ready', async () => {
  const info = client.info;
  const number = info?.wid?.user ?? 'unknown';
  logger.info(`WhatsApp client ready, logged in as ${number}`);
});

client.on('disconnected', (reason) => {
  logger.warn(`WhatsApp disconnected (reason: ${reason}), attempting reconnect in 10s...`);
  setTimeout(async () => {
    try {
      await client.initialize();
    } catch (err) {
      logger.error(`Reconnect failed: ${err.message}`, { stack: err.stack });
    }
  }, 10_000);
});

// ── Incoming message handler ──────────────────────────────────────────────────

client.on('message', async (message) => {
  // 1. Ignore group messages
  if (isGroupId(message.from)) {
    logger.debug(`Ignored group message from ${message.from}`);
    return;
  }

  // 1b. Skip messages that arrived before this app session started
  //     (prevents responding to pending/cached messages on startup)
  if (typeof message.timestamp === 'number' && message.timestamp < APP_START_TIME) {
    logger.debug(
      `Skipped pre-start message from ${message.from} (msg_ts=${message.timestamp}, app_start_ts=${APP_START_TIME})`,
    );
    return;
  }

  // 2. Text-only filter
  if (message.type !== 'chat') {
    const normalized = normalizePhone(message.from);
    const contact = normalized
      ? config.allowedContacts.find((c) => c.phone === normalized)
      : null;
    const label = contact ? contact.name : (normalized ?? message.from);
    logger.debug(
      `Ignored non-text message from ${label}, type: ${message.type}`,
    );
    return;
  }

  // 3. Whitelist guard — resolve via lookups/fuzzy match
  const phoneToUse = await resolveWhitelistedPhone(message.from);
  if (!phoneToUse) {
    logger.debug(`Ignored message from non-whitelisted contact: ${message.from}`);
    return;
  }
  const contact = config.allowedContacts.find((c) => c.phone === phoneToUse);
  const preview = (message.body || '').substring(0, 60);
  logger.info(
    `Incoming message from ${contact?.name ?? phoneToUse} (${phoneToUse}): ${preview}${(message.body || '').length > 60 ? '...' : ''}`,
  );

  // 4. Hand off to scheduler (stores message + starts/resets timer)
  onIncomingMessage(phoneToUse, message.body);
});

// ── Outgoing message handler (manual reply detection) ─────────────────────────

client.on('message_create', async (message) => {
  // Only care about messages WE sent
  if (!message.fromMe) return;

  // Ignore group sends
  if (isGroupId(message.to)) return;

  // Resolve message.to — may be @lid when replying from phone
  const recipientPhone = await resolveWhitelistedPhone(message.to);
  if (!recipientPhone) return;

  onOutgoingMessage(recipientPhone);
});

// ── Global error handlers — prevent process crashes ───────────────────────────

process.on('uncaughtException', (err) => {
  logger.error(`Uncaught exception: ${err.message}`, { stack: err.stack });
});

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason);
  const stack = reason instanceof Error ? reason.stack : undefined;
  logger.error(`Unhandled promise rejection: ${message}`, { stack });
});

// ── Boot sequence ─────────────────────────────────────────────────────────────

async function main() {
  // Step 1: health checks (Ollama ping, model validation, logs dir)
  await runHealthChecks();
  logger.info('App started, Ollama health OK');

  // Step 2: load per-contact message history from disk
  initStore();

  // Step 3: give the scheduler a reference to the WhatsApp client
  initScheduler(client);

  // Step 4: start WhatsApp
  await client.initialize();
}

main().catch((err) => {
  logger.error(`Fatal startup error: ${err.message}`, { stack: err.stack });
  process.exit(1);
});
