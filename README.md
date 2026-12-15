# AI Chat Manager

A small browser extension that makes long AI chat conversations easier to navigate. It adds a prompt bar on the right edge of the page, an on-demand outline of all your prompts, and highlights for the messages that matter. Currently supports ChatGPT; the code is organised so other sites can be added.

## Features

- **Prompt bar**: one thin line per prompt on the right edge. Hover for a preview, click to jump there. The line for the prompt you're currently reading is highlighted, even while you're deep inside a long reply.
- **Every prompt, not just the rendered ones**: ChatGPT only renders the messages near the viewport, so the bar reads the full prompt list from the conversation itself.
- **Jump anywhere**: clicking a prompt that isn't rendered yet scrolls toward it until it appears, then animates to it and briefly flashes it. Scrolling, touching or pressing a key cancels a jump in progress.
- **Outline panel**: click the list icon above the bar to open a numbered list of all your prompts with their text. It follows your reading position and closes with Esc or a click outside.
- **Highlights**: hover any prompt or reply and click the star to mark it (shift-click a bar to highlight a prompt). A dot appears next to that prompt's line (left dot = prompt, right dot = reply), and the outline can filter to highlights only. Highlights are saved per conversation in this browser and don't sync across devices.
- **Follows the site's theme**: light/dark is detected from the page itself, not the OS setting.
- **Health check**: if the site changes its markup and nothing matches any more, a warning is logged to the console instead of failing silently.

## Setup

### 1. Prerequisites

- Node.js
- pnpm
- A Chromium-based browser (Chrome, Edge, Brave, Arc, ...) with ChatGPT open at <https://chatgpt.com>

### 2. Build it

```bash
git clone https://github.com/NandkishorJadoun/ai-chat-manager.git
cd ai-chat-manager
pnpm install
pnpm run build
```

### 3. Load it into your browser

1. Go to `chrome://extensions/`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked**
4. Pick the `dist/` folder

Open or refresh ChatGPT and the bar appears on the right side of any conversation.

## Project structure

```
manifest.json            extension manifest (permissions, which sites it runs on)
vite.config.ts           builds src/main.ts into dist/main.js + dist/main.css
src/
  main.ts                entry point: wires everything together, one throttled page observer
  styles.css             all styles, themed with CSS variables
  health-check.ts        console warning when the site's markup stops matching
  platform/              everything specific to one AI chat site
    types.ts             the PlatformAdapter interface
    index.ts             picks the adapter for the current site
    chatgpt.ts           ChatGPT selectors + its conversation data
  data/
    prompts.ts           the prompt list: the site's full list merged with what's rendered
    highlights.ts        highlight storage (chrome.storage.local)
  nav/
    active.ts            which prompt you're currently reading
    jump.ts              scrolling to a message, including ones not rendered yet
  ui/
    bar.ts               the right-edge bar and highlight dots
    panel.ts             the outline panel
    star.ts              the hover star that toggles highlights
    tooltip.ts           shared hover tooltip
    theme.ts             light/dark detection
```

## Adding another AI chat site

Everything site-specific is behind the `PlatformAdapter` interface in `src/platform/types.ts`.

1. Create `src/platform/<site>.ts` implementing it. The key piece is a stable way to find each message and to tell which prompt it belongs to. Prefer `data-*` / `aria-*` attributes over class names.
2. Add the adapter to `ADAPTERS` in `src/platform/index.ts`.
3. Add the site to `content_scripts[0].matches` in `manifest.json`.

`fetchPrompts` is optional. Without it the bar only lists the prompts the page has rendered.

## Troubleshooting

- **Nothing appears**: refresh the tab after loading or updating the extension, and check the page console for `[AI Chat Manager]` warnings. A "No chat messages matched" warning means the site's markup changed; update `src/platform/chatgpt.ts`.
- **A jump stops short**: a long jump scrolls until the page renders the target and gives up when it stops making progress. Click it again, or scroll closer first.
- **Highlights don't save**: make sure `"storage"` is listed under `permissions` in `manifest.json`, then reload the extension.

## Roadmap

- **Claude support** and **Gemini support**: the platform layer is ready; each needs an adapter.
- Collapsing long replies.

## Donate

If this extension saved you time, consider buying me a coffee:

**[buymeacoffee.com/nandkishorjadoun](https://buymeacoffee.com/nandkishorjadoun)**

## Contributing

Bug reports, ideas, and PRs are welcome. Open an issue or send a pull request. If you're changing how something looks, a screenshot or GIF helps a lot.

## Contact

Open an issue or PR on [GitHub](https://github.com/NandkishorJadoun/ai-chat-manager).