# WhatsApp Automation Agent

A small, local WhatsApp auto-reply agent that uses a locally-hosted LLM (via Ollama) to generate quick, natural replies for a controlled set of contacts.

It is designed for **privacy, reliability, and conversational quality**, using live WhatsApp chat context and short Indian-style messaging.

---

## 🚀 Why this project

- Fast local replies using Ollama (no cloud dependency)
- Per-contact tone and constraints via `config.js`
- Uses live WhatsApp messages (up to 20 recent) for context
- Persists history for audit and recovery

---

## ✨ Highlights

- Fetches up to 20 recent messages (oldest → newest)
- Debounce logic to avoid multiple replies in bursts
- Strict system prompt to reduce hallucinations
- Whitelist-only auto replies for safety
- Detects manual replies and cancels automation

---

## 📦 Requirements

- Node.js 18+ (or latest LTS)
- Ollama running locally with a pulled model
- WhatsApp Web session (via `whatsapp-web.js`)

---

## ⚡ Quick Start

### 1. Install dependencies

```bash
cd whatsapp-agent
npm install
```

### 2. Configure `config.js`

- Set `ollamaBaseUrl`
- Set `ollamaModel`
- Add allowed phone numbers in `allowedContacts`
- Adjust:
  - `replyDelayMs`
  - `maxContextMessages`

### 3. Start the agent

```bash
node index.js
```

Or use:

```bash
start-agent.bat
```

---

## 📁 Project Structure

| File | Description |
|------|------------|
| `index.js` | App entry point and event wiring |
| `replyScheduler.js` | Handles debounce & reply timing |
| `ollamaClient.js` | Fetches messages & calls LLM |
| `messageStore.js` | Stores chat history in memory + logs |
| `config.js` | Main configuration |

---

## 🧠 Context & History Handling

- Uses **live WhatsApp messages** for reply generation
- Fetches up to `LIVE_FETCH_LIMIT` (default 20)
- Messages are ordered **oldest → newest**

### Fallback behavior

- If live fetch fails:
  - System prompt still runs
  - Logs act as backup history

---

## 🔄 Session Start Behavior

- App records `APP_START_TIME`
- Ignores messages older than start time
- Prevents replying to old/cached messages

> You can optionally filter messages inside `fetchLiveMessages()` for stricter control.

---

## 📜 Logs & Persistence

- Stored in `/logs` directory
- Files include:
  - `history_<phone>.json` → chat history
  - `app-YYYY-MM-DD.log` → app logs

### Why logs exist

- Debugging
- Recovery after restart
- Manual inspection

---

## 🛠 Common Issues & Fixes

### Fewer messages fetched

- Only text messages are included
- Media/stickers are ignored
- WhatsApp cache may be limited after restart

### Ollama errors

- Check:
  - `ollamaBaseUrl`
  - Model availability
- Increase timeout if needed

### Duplicate replies

- Add in-flight lock in `replyScheduler`
- Pre-check latest message before sending

---

## 🔧 Customization Ideas

- Merge live + persisted history
- Add per-contact prompt styles
- Implement quiet hours (no replies at night)
- Include media captions in context

---

## 🔐 Security & Safety

- Replies only to **whitelisted contacts**
- Local processing (no external API)
- Reduced hallucination via strict prompting

> Always verify important information manually.

---

## 🤝 Contributing

- Fork and submit PRs
- Follow existing code style
- Add tests for new features

---

## 📄 License

MIT License (modifiable)

---

## 💡 Future Improvements

- Better context merging
- Debug logging for message fetch
- Time-based message filtering
