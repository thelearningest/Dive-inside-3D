# Dive inside

Ask out loud about something physical, and within seconds an interactive 3D model builds part by part — turn it, click any part, and dive inside from organ system to cell to DNA to molecule.

Built on 2026-12-05 at **JustBuildLah with Gemini 4**.

## Run locally

Requires Node.js 20+.

```bash
GEMINI_API_KEY=your_key_here npm start
```

Open http://127.0.0.1:8080 (or set `PORT` to use another port).

Voice sessions last up to 15 minutes on a direct localhost connection during development. Production and remote connections default to 10 minutes. Set `LIVE_SESSION_MAX_MS` to override both limits in milliseconds. The daily spending cap still applies.

- Drag to rotate the 3D model, scroll to zoom.
- Click any part to select it, or hover/click highlighted part names in the caption (or press **Follow**) to point directly to that part on the 3D stage.
- Health check: `GET /healthz`.

## Security isolation

Generated drawing statements execute inside `public/draw-stage/stage-worker.js`, which is served with its own `Content-Security-Policy` (`default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'; worker-src 'none'`) so worker code cannot access the network or spawn nested workers. The card frame (`public/card.html`) is likewise served with `connect-src 'none'`.

## Deploy to Cloud Run

```bash
gcloud run deploy dive-inside \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --timeout=660 \
  --min-instances=1 \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest
```

## Licence & third-party notices

- Application code: [MIT](LICENSE).
- Vendored 3D drawing stage in `public/draw-stage/`: OpenClicky (MIT) with three.js r172 (MIT). See [public/draw-stage/LICENSE](public/draw-stage/LICENSE) and [public/draw-stage/NOTICE.md](public/draw-stage/NOTICE.md).
