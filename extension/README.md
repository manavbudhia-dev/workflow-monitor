# Threadkeeper

A Chrome extension (Manifest V3) that adds folders, tags, saved prompts, prompt chains, bookmarks, full-text search and export to **ChatGPT, Claude, Gemini and Grok**. It runs inside those sites using your existing logins. There's no backend and no API key: all data stays in `chrome.storage.local` in your browser profile.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this `extension/` folder.
3. Open chatgpt.com, claude.ai, gemini.google.com or grok.com. Click the round **T** button (bottom right) or press **Alt+Shift+T**.

## Features

| Area | What it does |
|---|---|
| Folders | Nested folders with colors, one tree for chats from all four AIs. Collapse, rename, move, delete, export a whole folder. |
| Pins & tags | Pin chats, add your own tags, filter by tag. **Smart tags** auto-categorize chats (coding, writing, research, math & science, business) from editable keyword rules. |
| Bulk actions | Select many chats to move, export (MD/JSON) or forget. |
| Search | Full-text search across titles and every message of every chat you've opened, all platforms. Filters: platform, role, date, exclude words, exact phrase. Results grouped by AI; click to jump to the exact message. Export findings as Markdown. |
| Find in chat | `Alt+Shift+F`: highlight-and-step search inside the open chat (uses the CSS Highlight API, so the page DOM is untouched). |
| Saved prompts | Type `//` in the chat box to pick a prompt. `{{variable}}` / `{{variable:default}}` placeholders open a fill-in form. |
| Prompt library | 22 built-in prompts in 10 categories, a prompt of the day, one-click save to your prompts. |
| Prompt chains | Type `..` (or press ▶ in the panel) to run a multi-step sequence. Each step is sent after the previous reply finishes. Up to 25 steps, stoppable. |
| Context mentions | Type `@@` to insert the transcript of another past chat (any platform) as context. Newest messages are kept when it's long. |
| Bookmarks | Hover any message → ★. Colors, notes, jump back to the exact message, export as Markdown. |
| Message toolbar | Hover a message to copy, collapse or read it aloud. |
| Export | Current chat as TXT, Markdown (YAML front matter), JSON, HTML or PDF (print dialog). Copy whole chat as Markdown. |
| Continue elsewhere | Open the current conversation on another AI with the transcript pre-filled (you press send). |
| Composer badge | Live word/character count and a context-window meter (rough ~4 chars/token estimate; window sizes are configurable). |
| Notifications | Sound when a reply finishes (4 sounds). |
| Read aloud | `Ctrl/⌘+Shift+L` reads the last reply with the browser's speech engine. Voice and speed in settings. |
| Command palette | `Ctrl/⌘+Shift+K`: every action plus your prompts and chains, fuzzy-filtered. |
| Usage stats | Prompts today / 7 days / streak and a 14-day chart. |
| Settings & backup | Per-site on/off, accent color, toggles, smart-tag rule editor, full JSON backup/restore, clear index. |

### Shortcuts

| Action | Keys |
|---|---|
| Open/close panel | `Alt+Shift+T` |
| Search all chats | `Ctrl/⌘+Shift+.` or `Alt+Shift+S` |
| Find in chat | `Alt+Shift+F` |
| Command palette | `Ctrl/⌘+Shift+K` |
| Collapse/expand all | `Ctrl/⌘+Shift+E` |
| Read last reply | `Ctrl/⌘+Shift+L` |

## How it works

- `src/content/platforms.js`: one adapter per site. **Every DOM selector lives here.** These sites change their markup often; when something stops working on one site, this is the file to update.
- `src/content/chat.js`: reads messages, indexes chats (`content:<platform>:<id>` keys), smart tags, search, export, handoff.
- `src/content/overlay.js`: Shadow-DOM UI (toasts, modals, `//` picker, message toolbar, find bar, badge, audio).
- `src/content/panel.js`: the side panel (Chats, Prompts, Marks, Search, Tools).
- `src/content/composer.js`: `//`, `..`, `@@` triggers, chain runner, command palette.
- `src/content/main.js`: bootstrap, shortcuts, SPA navigation, reply-finished detection.
- `popup/`, `options/`, `export/` (PDF print page), `src/background.js` (command relay).

A chat is indexed for search when you open it. Chats you have never opened in the browser since installing aren't searchable yet.

## Limits

- It doesn't delete or archive chats on the AI sites themselves. "Forget" only removes them from Threadkeeper.
- No cloud sync between devices. Use Settings → Export/Import backup.
- "Continue on another AI" and `@@` insert the raw transcript (trimmed to a set length). They don't summarize it, because there is no AI backend.
- The context meter is an estimate, not the model's real token count.

## Development

```bash
node tools/make-icons.mjs     # regenerate icons
node tools/e2e-test.cjs       # Playwright test against mock ChatGPT/Claude pages
```
