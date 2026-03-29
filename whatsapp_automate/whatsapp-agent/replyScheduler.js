// ─────────────────────────────────────────────────────────────────────────────
//  replyScheduler.js — Manages per-contact 30-second debounce timers and
//  manual reply detection. Owns the "should the bot reply?" decision.
// ─────────────────────────────────────────────────────────────────────────────

import config from './config.js';
import logger from './logger.js';
import { addMessage } from './messageStore.js';
import { generateReply } from './ollamaClient.js';

// ── Internal state ────────────────────────────────────────────────────────────
// Map<phone, ReturnType<setTimeout>> — one pending timer per contact at most
const pendingTimers = new Map();

// WhatsApp client reference — injected via init()
let whatsappClient = null;

/**
 * Must be called once with the WhatsApp client instance before any scheduling.
 * @param {import('whatsapp-web.js').Client} client
 */
function init(client) {
  whatsappClient = client;
}

/**
 * Finds a contact config entry by phone number.
 * @param {string} phone
 * @returns {{ phone: string, name: string, description: string } | undefined}
 */
function findContact(phone) {
  return config.allowedContacts.find((c) => c.phone === phone);
}

/**
 * Cancels the pending auto-reply timer for a contact if one exists.
 * @param {string} phone
 * @returns {boolean} true if a timer was cancelled, false if none was pending.
 */
function cancelTimer(phone) {
  if (pendingTimers.has(phone)) {
    clearTimeout(pendingTimers.get(phone));
    pendingTimers.delete(phone);
    return true;
  }
  return false;
}

/**
 * Triggers the full auto-reply pipeline for a contact:
 * 1. Calls Ollama to generate a reply.
 * 2. Validates the reply.
 * 3. Sends the reply via WhatsApp.
 * 4. Stores the reply in message history.
 * @param {{ phone: string, name: string, description: string }} contact
 */
async function triggerAutoReply(contact) {
  const { phone, name } = contact;
  pendingTimers.delete(phone); // timer has fired; clean up the map entry

  if (!whatsappClient) {
    logger.error('replyScheduler: WhatsApp client not initialised');
    return;
  }

  const replyText = await generateReply(contact, whatsappClient);

  if (!replyText || typeof replyText !== 'string' || replyText.trim() === '') {
    logger.error(`Auto-reply aborted for ${name}: Ollama returned empty content`);
    return;
  }

  const trimmedReply = replyText.trim();
  const contactId = `${phone}@c.us`;

  try {
    await whatsappClient.sendMessage(contactId, trimmedReply);
    addMessage(phone, 'assistant', trimmedReply);
    logger.info(
      `Auto-reply sent to ${name}: ${trimmedReply.substring(0, 80)}${trimmedReply.length > 80 ? '...' : ''}`,
    );
  } catch (err) {
    logger.error(`Failed to send message to ${name}: ${err.message}`, {
      stack: err.stack,
    });
  }
}

/**
 * Called when an incoming message is received from a whitelisted contact.
 * Stores the message and (re)starts the debounce timer.
 * @param {string} phone  Sender's phone number (without @c.us)
 * @param {string} text   Plain-text message body
 */
function onIncomingMessage(phone, text) {
  const contact = findContact(phone);
  if (!contact) return; // safety guard — should not reach here

  // Store the incoming message in history
  addMessage(phone, 'user', text);

  // Debounce: reset timer on every new message within the window
  const hadTimer = cancelTimer(phone);
  if (hadTimer) {
    logger.info(`Timer reset for ${contact.name} — new message received`);
  } else {
    logger.info(
      `Timer started for ${contact.name} — auto-reply in ${config.replyDelayMs / 1000}s`,
    );
  }

  const timerId = setTimeout(() => {
    triggerAutoReply(contact);
  }, config.replyDelayMs);

  pendingTimers.set(phone, timerId);
}

/**
 * Called when an outgoing message is detected (message_create with fromMe=true).
 * If a timer is pending for that contact, cancel it — user replied manually.
 * @param {string} recipientPhone  Recipient's phone number (without @c.us)
 */
function onOutgoingMessage(recipientPhone) {
  const contact = findContact(recipientPhone);
  if (!contact) return;

  const cancelled = cancelTimer(recipientPhone);
  if (cancelled) {
    logger.info(
      `Manual reply detected for ${contact.name}, auto-reply cancelled`,
    );
  }
}

export { init, onIncomingMessage, onOutgoingMessage };
