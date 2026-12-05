# Dive inside

Ask out loud about something physical, and within seconds an interactive 3D model builds part by part — turn it, click any part, and dive inside from organ system to cell to DNA to molecule.

Built on 2026-12-05 at **JustBuildLah with Gemini 4**.

[Try Dive inside on Cloud Run](https://dive-inside-1067203627165.asia-southeast1.run.app)

## How a lesson works

Gemini Live hears your question and narrates the lesson. Gemini Flash writes a sequence of drawing instructions for OpenClicky's stage. The browser coordinates each step with the audio and sends the name of a part you click back to the tutor. You can ask about that part or build a closer view.

## Run locally

Requires Node.js 20+.

```bash
npm ci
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

## Credits and licences

The Dive inside contributors license the [application code under MIT](LICENSE). An earlier prototype informed the design. Its source is excluded from this repository. The [build plan](docs/PLAN.md) describes what carried over.

- [OpenClicky's drawing stage](https://github.com/prasanthsasikumar/openclicky/tree/8ed06a54b1e78422554c6b0ebf52b3dfe98aa6ee/draw-stage) supplies the drawing language, animation and model geometry. Copyright © 2026 Prasanth Sasikumar and OpenClicky contributors. See the [MIT licence](public/draw-stage/LICENSE) and [file checksums](public/draw-stage/NOTICE.md).
- [three.js r172](https://github.com/mrdoob/three.js/tree/r172) renders the 3D scenes. Copyright © 2010–2024 three.js authors. OpenClicky bundles it with the stage. See the [MIT licence](public/draw-stage/vendor/three/LICENSE) and [packaging note](public/draw-stage/vendor/three/README.txt).

The server uses Google's [Gen AI JavaScript SDK](https://github.com/googleapis/js-genai) and [ws](https://github.com/websockets/ws). npm installs both dependencies.

The [demo sources](docs/SOURCES.md) credit OpenStax, PubChem and the other references used to check the examples. They also explain where the models simplify the science.
