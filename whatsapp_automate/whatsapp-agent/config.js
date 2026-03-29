// ─────────────────────────────────────────────────────────────────────────────
//  config.js — All user-facing configuration lives here.
//  Edit allowedContacts to control who the bot will reply to.
// ─────────────────────────────────────────────────────────────────────────────

const config = {
  // ── Ollama settings ──────────────────────────────────────────────────────
  ollamaBaseUrl: 'http://localhost:11434',
  // Use the exact model identifier you pulled into Ollama (e.g. 'mistral:7b')
//   ollamaModel: 'mistral:7b',
  ollamaModel: 'llama3.1:8b',
  // ollamaModel: 'gpt-oss:20b',

  // ── Bot behaviour ────────────────────────────────────────────────────────
  replyDelayMs: 10000,        // how long to wait before auto-replying (ms)
  maxContextMessages: 30,     // max history entries sent to the LLM as context

  // Name used in the system prompt to identify the phone owner
  ownerName: 'me',

  // ── WhatsApp session ─────────────────────────────────────────────────────
  sessionName: 'whatsapp-agent-session',

  // ── Whitelisted contacts ─────────────────────────────────────────────────
  // ONLY these contacts will ever receive auto-replies.
  // phone: international format, no '+', no spaces — e.g. "919876543210"
  // description: one-line hint that shapes the LLM tone for this contact
  allowedContacts: [
    {
      phone: '910000000000',
      name: 'Home',
      description:
        'My home phone, respectful, well-mannered, use Hindi-English mix (Hinglish)',
    },
    {
      phone: '910000000000',
      name: 'Brother',
      description:
        'My elder brother, respectful, friendly and casual tone, use English (preferred), or English-Hindi mix (Hinglish)',
    },
    {
      phone: '910000000000',
      name: 'Sumit',
      description:
        'My college buddy Sumit, respectful, friendly, funny and casual tone, use English (preferred) or Hindi-English mix (Hinglish)',
    },
    {
      phone: '910000000000',
      name: 'Office Events',
      description:
        'Office Events contact, respectful, professional, use English (preferred) or Hindi-English mix (Hinglish)',
    },
    {
      phone: '910000000000',
      name: 'Raman',
      description:
        'Raman my office colleague, respectful, professional, corporate, use English (preferred) or Hindi-English mix (Hinglish)',
    },
  ],
};

export default config;
