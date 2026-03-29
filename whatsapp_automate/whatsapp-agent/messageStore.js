// ─────────────────────────────────────────────────────────────────────────────
//  messageStore.js — Per-contact in-memory message history with JSON file
//  persistence. History survives process restarts.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import config from './config.js';
import logger from './logger.js';

// ── Internal store — Map<phone, Message[]> ────────────────────────────────────
// Message shape: { role: 'user'|'assistant', content: string, timestamp: string }
const store = new Map();

// ── Helpers ───────────────────────────────────────────────────────────────────

function historyFilePath(phone) {
  return path.resolve('logs', `history_${phone}.json`);
}

/**
 * Loads saved history for a contact from disk.
 * Non-fatal: if the file doesn't exist or is corrupt, we start with an empty array.
 */
function loadHistory(phone) {
  const filePath = historyFilePath(phone);
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      store.set(phone, parsed.slice(-config.maxContextMessages));
      logger.debug(`Loaded ${store.get(phone).length} history entries for ${phone}`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      logger.warn(`Could not load history for ${phone}: ${err.message}`);
    }
    store.set(phone, []);
  }
}

/**
 * Persists the current history for a contact to disk asynchronously.
 * Errors are logged but never thrown (non-blocking, fire-and-forget).
 */
function persistHistory(phone) {
  const filePath = historyFilePath(phone);
  const data = JSON.stringify(store.get(phone) ?? [], null, 2);
  fsPromises.writeFile(filePath, data, 'utf8').catch((err) => {
    logger.error(`Failed to persist history for ${phone}: ${err.message}`);
  });
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Initialises history for all whitelisted contacts on startup.
 * Must be called once before any addMessage() calls.
 */
function initStore() {
  for (const contact of config.allowedContacts) {
    loadHistory(contact.phone);
  }
}

/**
 * Returns the full message history for a contact.
 * If the contact has never been seen, returns an empty array.
 * @param {string} phone
 * @returns {{ role: string, content: string, timestamp: string }[]}
 */
function getHistory(phone) {
  if (!store.has(phone)) {
    store.set(phone, []);
  }
  return store.get(phone);
}

/**
 * Appends a message to the contact's history, enforcing the FIFO size cap,
 * and schedules an async write to disk.
 * @param {string} phone
 * @param {'user'|'assistant'} role
 * @param {string} content
 */
function addMessage(phone, role, content) {
  if (!store.has(phone)) {
    store.set(phone, []);
  }

  const history = store.get(phone);
  history.push({
    role,
    content,
    timestamp: new Date().toISOString(),
  });

  // FIFO eviction — keep only the most recent maxContextMessages entries
  if (history.length > config.maxContextMessages) {
    history.splice(0, history.length - config.maxContextMessages);
  }

  persistHistory(phone);
}

export { initStore, getHistory, addMessage };
