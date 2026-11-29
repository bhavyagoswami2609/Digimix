---
name: digimixer-deploy
description: >-
  Build and deploy Digimixer to Cloudflare Pages with MediaPipe WASM isolation headers
  and IPv4-first Wrangler networking. Use when deploying or updating the live site.
---

# Deploy Digimixer to Cloudflare Pages

## Steps
1. Verify `public/_headers` includes `Cross-Origin-Embedder-Policy: require-corp` and `Cross-Origin-Opener-Policy: same-origin` so MediaPipe WASM works cleanly.
2. Run tests and production build:
   `npm test && npm run build`
3. Deploy `dist/` with IPv4-first DNS resolution (prevents Undici 10s connect timeouts on IPv6):
   `NODE_OPTIONS="--dns-result-order=ipv4first" wrangler pages deploy dist --project-name digimixer --commit-dirty=true`
4. Verify live HTTP 200 and headers:
   `curl -sI https://digimixer.pages.dev | head -n 12`
