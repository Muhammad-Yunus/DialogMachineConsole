<div align="center">

# DialogMachine Console

**Unified Voice AI Agent Control Plane, RAG Knowledge Base, Embedded Display Studio & ESP32-S3 Firmware Builder**

<p>
  <img src="https://img.shields.io/badge/React-19-1677FF?style=for-the-badge&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Express-Node.js-111827?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Express Node.js" />
  <img src="https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL + Drizzle ORM" />
  <img src="https://img.shields.io/badge/RustFS-S3_Presigned-F97316?style=for-the-badge&logo=amazons3&logoColor=white" alt="RustFS S3 Storage" />
  <img src="https://img.shields.io/badge/Gemini_AI-STT_/_TTS_/_LLM-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Gemini AI" />
  <img src="https://img.shields.io/badge/ESP32--S3-Arduino_SDK-0EA5E9?style=for-the-badge&logo=espressif&logoColor=white" alt="ESP32-S3 Arduino" />
  <img src="https://img.shields.io/badge/Auth-Dual_JWT_+_AES--256-10B981?style=for-the-badge&logo=jsonwebtokens&logoColor=white" alt="Dual JWT Security" />
</p>

</div>

---

## Product Showcase

<p align="center">
  <img src="docs/screenshot-3.png" alt="Pre-Flash Agent Playground, Display Preview & Pipeline Trace" width="100%" />
  <br />
  <sub><b>Pre-Flash Agent Playground</b> — End-to-end STT, RAG, MCP tool calling, IoT GPIO control, TTS playback, and live 128×128 Display HUD simulation before flashing hardware.</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshot-1.png" alt="Agents Management Console" width="100%" />
      <br />
      <sub><b>1. Agents Fleet &amp; Devices</b> — Manage AI personas, active models, and linked embedded nodes.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshot-2.png" alt="Agent Role, Model, Speaker Recognition & MCP Configuration" width="100%" />
      <br />
      <sub><b>2. Agent Configure Studio</b> — Bilingual voice roles (Indonesian &amp; English), memory, speaker recognition, and MCP tools.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshot-4.png" alt="Embedded Display UI Designer" width="100%" />
      <br />
      <sub><b>3. Embedded Display UI Designer</b> — Pixel-accurate 128×128 RGB565 &amp; 128×64 1-bit layout editor compiling to <code>ui_layout.h</code>.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshot-5.png" alt="Voice Clone Library" width="100%" />
      <br />
      <sub><b>4. Voice Clone Library</b> — Manage custom designed &amp; cloned voice personas stored in RustFS.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshot-6.png" alt="Clone & Design Voice Persona Modal" width="100%" />
      <br />
      <sub><b>5. Voice Persona Capture</b> — Live microphone voice-note capture, spectrum feedback, and Gemini timbre analysis.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshot-7.png" alt="Knowledge Base Document Manager" width="100%" />
      <br />
      <sub><b>6. Knowledge Base Documents</b> — Manage indexed datasheets, recall tests, and inspected text chunks.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshot-8.png" alt="Presigned Chunked Document Upload Modal" width="100%" />
      <br />
      <sub><b>7. Chunked Presigned Upload</b> — Direct-to-RustFS 5 MB multipart uploads and configurable boundary-aware text chunking.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshot-9.png" alt="Firmware Builder History & Downloads" width="100%" />
      <br />
      <sub><b>8. Firmware Build History</b> — Download full Arduino ZIP bundles, sketches, <code>config.h</code>, and <code>ui_layout.h</code>.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshot-10.png" alt="ESP32-S3 Firmware Build Configuration" width="100%" />
      <br />
      <sub><b>9. ESP32-S3 Firmware Builder</b> — Configure target board, INMP441 I2S Mic, PCM5102A DAC, LCD/OLED GPIO, and Wi-Fi.</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshot-11.png" alt="Firmware Build Logs & C++ Source Inspector" width="100%" />
      <br />
      <sub><b>10. Build Log &amp; C++ Inspector</b> — Inspect GPIO validation, provisioned Device JWT, and generated C++ firmware sources.</sub>
    </td>
  </tr>
</table>

---

## Project Structure

```text
dialogmachine/
├── .env.example                     # Environment configuration template (DB, RustFS, Gemini, Encryption)
├── .gitignore                       # Ignores build outputs, secrets, and public/assets/aistudio/
├── drizzle.config.ts                # Drizzle Kit configuration scoped to schema "dialogmachine"
├── index.html                       # SPA entry shell & OpenGraph metadata
├── metadata.json                    # App capability manifest (microphone permission, server-side Gemini)
├── package.json                     # Dependencies, dev/build/lint scripts
├── server.ts                        # Express API server, WebSocket log stream, SSRF-safe chunk relay & Vite host
├── tsconfig.json                    # Strict TypeScript compiler configuration
├── vite.config.ts                   # Vite + Tailwind v4 + React 19 build pipeline
├── docs/                            # README showcase screenshots (screenshot-1.png .. screenshot-11.png)
└── src/
    ├── App.tsx                      # Root console router, auth bootstrap, theme & bilingual state
    ├── main.tsx                     # React 19 DOM mount
    ├── index.css                    # Tailwind CSS v4 entrypoint & custom utility classes
    ├── types.ts                     # Shared TypeScript domain contracts (Agents, Devices, KB, Display, Firmware)
    ├── db/
    │   ├── index.ts                 # PostgreSQL connection pool, schema creation & auto-migration bootstrap
    │   └── schema.ts                # Drizzle schema ("dialogmachine") tables & relations
    ├── lib/
    │   ├── api.ts                   # In-memory JWT fetch wrapper, WAV playback & file download helpers
    │   ├── displayRenderer.ts       # Adafruit_GFX-matched HTML5 pixel canvas, RGB565 & 1-bit bitmap compiler
    │   ├── i18n.ts                  # Indonesian & English console localization dictionaries
    │   └── presignedUpload.ts       # Direct RustFS presigned PUT & 5 MB multipart chunk uploader
    ├── server/
    │   ├── auth.ts                  # Scrypt password hashing + separate User JWT & Device JWT verification
    │   ├── crypto.ts                # AES-256-GCM encryption/decryption for custom LLM & MCP credentials
    │   ├── firmware.ts              # ESP32-S3 Arduino (.ino), config.h, ui_layout.h PROGMEM & PlatformIO generator
    │   ├── gemini.ts                # Gemini STT, TTS, LLM agent orchestration, RAG recall & MCP JSON-RPC client
    │   ├── logger.ts                # Structured PostgreSQL system logger + WebSocket live broadcaster
    │   └── storage.ts               # RustFS S3 client, CORS setup, presigned URLs & multipart upload lifecycle
    └── components/
        ├── AuthScreen.tsx           # Console sign-in & operator registration screen
        ├── Navbar.tsx               # Top navigation bar, language toggle, dark mode & profile menu
        ├── AgentsView.tsx           # Agent cards grid, search bar & quick device pairing actions
        ├── ConfigureAgentModal.tsx  # Role, Voice, Custom LLM, Memory, Speaker Recognition & MCP setup tabs
        ├── DevicesModal.tsx         # Bound ESP32-S3 device manager, GPIO pinout, Display UI binding & JWT rotation
        ├── ChatHistoryModal.tsx     # Session transcript viewer & playback audit modal
        ├── PlaygroundView.tsx       # Pre-flash agent simulator with live audio spectrum, pipeline trace & virtual LCD
        ├── DisplayDesignerView.tsx  # Drag-and-resize embedded screen studio with RustFS image asset compiler
        ├── VoiceCloneView.tsx       # Voice cloning studio with WhatsApp-style live waveform recording & ETA timer
        ├── KnowledgeBaseView.tsx    # KB CRUD, presigned chunked upload, chunk inspector & vector recall tester
        ├── FirmwareBuilderView.tsx  # Build history, artifact inspector, Flash guide & Arduino ZIP exporter
        └── SystemLogsModal.tsx      # Real-time WebSocket & historical system telemetry log viewer
```

---

## Application System Architecture

```text
+---------------------------------------------------------------------------------------------------+
|                                   Web Console (React 19 + Vite)                                   |
|  Agents & Configure  |  Playground (STT->TTS)  |  Display UI Studio  |  KB RAG  |  Firmware IDE   |
+-----------+--------------------+-----------------------+-----------------+-------------+----------+
            |                    |                       |                 |             |
            | User Bearer JWT    | WebSocket /ws/logs    | Presigned PUT / | 5MB Parts   |
            v                    v                       | Multipart URL   | (Direct S3) |
+---------------------------------------------+          |                 v             |
|         Express Control Plane (server.ts)   |          +-------> +-------------------------+
|  - Dual JWT Auth (User vs Device tokens)    |                    |   RustFS Object Store   |
|  - AES-256-GCM Vault (Custom LLM & MCP keys)|<-- GetObject/Put --|  - kb/ (Docs & PDFs)    |
|  - Gemini STT / TTS / LLM + MCP JSON-RPC    |                    |  - voices/ (Audio)      |
|  - Boundary Text Chunker + Batch Embeddings |                    |  - display-assets/ (565)|
|  - ESP32-S3 Arduino + ui_layout.h Compiler  |                    |  - firmware/ (.zip/.ino)|
+----------------------+----------------------+                    +-------------------------+
                       |
                       | Drizzle ORM (Schema: "dialogmachine")
                       v
+---------------------------------------------+        +------------------------------------------+
|        PostgreSQL (Isolated Schema)         |        |        ESP32-S3 Hardware Node            |
|  users, agents, devices (JTI hash), kb_*,   |        |  - INMP441 (I2S Mic @ 16 kHz)            |
|  display_layouts, cloned_voices, logs       |<======>|  - PCM5102A (I2S DAC @ 24 kHz)           |
+---------------------------------------------+        |  - ST7735 128x128 SPI / OLED 128x64 I2C  |
                                                HTTPS  |  - ESP32-HTTP-Client + Device Bearer JWT |
                                              Device   |  - Real-time GPIO (Relay / PWM) + LCD UI |
                                                JWT    +------------------------------------------+
```

### Core Architectural Highlights

1. **Strict Dual Authentication Boundary**
   - **Console Users** authenticate via `scrypt` password hashes and receive short-lived User JWTs kept strictly in browser memory.
   - **Embedded Devices** use dedicated Device Bearer JWTs provisioned during device creation or firmware generation, tracked by `deviceTokenJti` and `deviceTokenHash` in PostgreSQL for instant per-node token rotation or revocation.
2. **Direct-to-RustFS Presigned & Chunked Uploads**
   - Files $\le 5\text{ MB}$ upload via S3 Presigned `PutObject` URLs; files $> 5\text{ MB}$ (up to $200\text{ MB}$) automatically initiate S3 Multipart Uploads and stream $5\text{ MB}$ parts directly to RustFS via presigned `UploadPart` URLs (`@aws-sdk/s3-request-presigner`), eliminating server memory bloat.
   - If a browser runs on HTTPS against an HTTP RustFS endpoint (Mixed Content), an SSRF-locked single-chunk relay endpoint (`PUT /api/storage/relay-presigned`) strictly validates the RustFS origin, user key prefix, and AWS SigV4 signature before forwarding individual chunks.
3. **Boundary-Aware RAG & Multimodal Agent Pipeline**
   - Uploaded PDFs (`pdf-parse`) and text files are chunked along paragraph, sentence, and word boundaries with configurable chunk size/overlap, batch-embedded with Gemini embeddings, and stored in `dialogmachine.kb_chunks`.
   - Agent turns fuse long-term memories, hybrid KB recall, speaker recognition links, external MCP tool schemas, and IoT GPIO tool definitions into either Gemini or any encrypted custom OpenAI-compatible provider.
4. **Hardware-Accurate Display Compiler & Firmware Generator**
   - The **Display UI Designer** renders using the exact `Adafruit_GFX` font grid ($6\times 8 \times \text{size}$), box wrapping rules, RGB565 16-bit color conversion, and Floyd-Steinberg 1-bit monochrome dithering used by the generated `ui_layout.h` C++ PROGMEM header.
   - The **Firmware Builder** validates ESP32-S3 strapping/GPIO conflicts and emits a ready-to-compile Arduino/PlatformIO package (`DialogMachine_ESP32S3.ino`, `config.h`, `ui_layout.h`, `platformio.ini`).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Motion |
| **Backend & Real-Time** | Node.js, Express 4, WebSockets (`ws`), Archiver (`.zip` streaming), `pdf-parse` |
| **Database & ORM** | PostgreSQL (isolated `dialogmachine` schema), Drizzle ORM (`pg` + `drizzle-orm`) |
| **Object Storage** | RustFS (S3-compatible API via `@aws-sdk/client-s3` & `@aws-sdk/s3-request-presigner`) |
| **AI & Agent Extensions** | Google `@google/genai` (STT, Gemini TTS / Voice Design, LLM, Embeddings), OpenAI-Compatible Custom LLMs, MCP JSON-RPC |
| **Security** | Scrypt Password Hashing, Dual User/Device JWT (`jsonwebtoken`), AES-256-GCM Secret Vault |
| **Embedded Hardware** | ESP32-S3 (Arduino Framework), `INMP441` I2S Microphone, `PCM5102A` I2S DAC, `ST7735` 1.44" SPI TFT (`128×128`), `SSD1306`/`SH1106` I2C OLED (`128×64` / `128×32`), `HTTPClient` |

---

## How to Build

### 1. Prerequisites

- **Node.js** `>= 20.x`
- **PostgreSQL** `>= 15` (with privileges to create/use the `dialogmachine` schema)
- **RustFS** (or S3-compatible object storage endpoint)
- **Google Gemini API Key** (`GEMINI_API_KEY`)

### 2. Configure Environment

Copy `.env.example` to `.env` and populate your credentials:

```bash
cp .env.example .env
```

Required variables:

```env
GEMINI_API_KEY="your-gemini-api-key"
APP_URL="http://localhost:3000"

DB_HOST="your-postgres-host"
DB_PORT="5432"
DB_NAME="postgres"
DB_USER="postgres"
DB_PASSWORD="your-postgres-password"
DB_SSL="true"

RUSTFS_BUCKET="dialogmachine"
RUSTFS_REGION="us-east-1"
RUSTFS_ENDPOINT="http://your-rustfs-endpoint:9000"
RUSTFS_ACCESS_KEY="your-rustfs-access-key"
RUSTFS_SECRET_KEY="your-rustfs-secret-key"

# 32-byte key or passphrase for AES-256-GCM credential encryption
CREDENTIAL_ENCRYPTION_KEY="change-this-to-a-strong-random-passphrase"
```

### 3. Install, Typecheck & Build

```bash
# Install dependencies
npm install

# Run TypeScript typecheck
npm run lint

# Push / verify Drizzle schema (the server also auto-bootstraps tables on startup)
npx drizzle-kit push

# Start development server (Express API + Vite SPA on port 3000)
npm run dev

# Or build optimized production frontend bundle into dist/
npm run build
```

### 4. Flashing Generated ESP32-S3 Firmware

1. Open **Firmware Builder** (or **Display UI** → **Flash Build**) in the web console.
2. Select target hardware (`INMP441` I2S mic pins, `PCM5102A` DAC pins, `ST7735` SPI or `SSD1306`/`SH1106` I2C display pins, Wi-Fi SSID/password, and optional Display Layout).
3. Click **Download → Full Arduino Project (.zip)**.
4. Compile and flash using **Arduino IDE** (board: `ESP32S3 Dev Module`, `USB CDC On Boot: Enabled`, `PSRAM: OPI PSRAM`) or **PlatformIO** (`pio run -t upload`).

---

## How to Deploy

### Option A: Single-Service Node.js Deployment (Cloud Run / VPS / Render)

The Express entrypoint (`server.ts`) serves both `/api/*` + WebSocket `/ws/logs` and the compiled `dist/` frontend on port `3000` (or `process.env.PORT`):

```bash
# 1. Build static frontend assets
npm run build

# 2. Run in production mode
NODE_ENV=production PORT=3000 npm start
```

- Ensure `APP_URL` matches your public HTTPS domain (the Firmware Builder embeds this URL into `config.h` for your ESP32-S3 devices).
- Terminate TLS at your load balancer or reverse proxy (Nginx / Caddy / Cloud Run) with WebSocket upgrade headers enabled for `/ws/logs`:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
}
```

### Option B: Direct Browser-to-RustFS TLS Setup (Recommended for Zero Relay Overhead)

For pure browser-direct presigned uploads without triggering mixed-content relay fallback:
1. Expose your **RustFS** endpoint behind HTTPS (e.g., `https://s3.yourdomain.com`) and set `RUSTFS_ENDPOINT="https://s3.yourdomain.com"`.
2. Ensure your proxy forwards `PUT`, `GET`, `POST`, `HEAD` requests and exposes the `ETag` response header for S3 multipart completion (the server automatically applies bucket CORS rules on first presigned upload).
