---
name: render-js-sites-with-r-jina
description: How to read JavaScript-rendered pages (e.g. kaggle.com) when no browser is connected - use https://r.jina.ai/<url>
metadata:
  type: reference
---

When `webfetch` returns nothing for a JS-rendered site (Kaggle, and likely other SPA sites) and no desktop browser is connected, prefix the URL with the Jina Reader proxy: `https://r.jina.ai/https://example.com/page`. It executes JS server-side and returns clean markdown.

Limits found on Kaggle:
- Works for `/overview`, `/data`, `/discussion`, `/discussion/<id>`, `/code`, `/leaderboard`.
- `/rules` only returns the generic "Kaggle Competition Foundational Rules" block. The sponsor's competition-specific rules are NOT captured. Use a search engine's cached snippets for that part, and know that competing sites' search indexes (DuckDuckGo, Bing) have little or no body snippet for it.
- Kaggle blocks headless renderers (microlink returns an empty `#root`).

See also [[kaggle-gemma-4-agent-competition-research]].