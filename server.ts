import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import JSZip from 'jszip';
import { WebSocketServer } from 'ws';
import { PDFParse } from 'pdf-parse';
import { and, desc, eq } from 'drizzle-orm';
import {
  ensureDatabaseReady,
  getDb,
  getDbInitStatus,
  isDbConfigured,
} from './src/db/index.ts';
import {
  agentMemories,
  agents,
  agentSpeakers,
  clonedVoices,
  conversations,
  customLlmProviders,
  devices,
  displayLayouts,
  firmwareBuilds,
  kbChunks,
  kbDocuments,
  knowledgeBases,
  messages,
  users,
  type DisplayLayoutSpec,
  type HardwareConfig,
  type McpServerConfig,
} from './src/db/schema.ts';
import {
  hashPassword,
  issueDeviceJwt,
  requireDeviceAuth,
  requireUserAuth,
  signUserJwt,
  verifyPassword,
  verifyUserTokenString,
  type AuthenticatedRequest,
} from './src/server/auth.ts';
import { decryptSecret, encryptSecret, maskSecretHint } from './src/server/crypto.ts';
import {
  analyzeVoiceSample,
  BUILTIN_VOICES,
  callExternalMcpRpc,
  embedTextForKb,
  findBuiltinVoice,
  retrieveKnowledgeChunks,
  runAgentTurn,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini,
  validateSafeExternalUrl,
} from './src/server/gemini.ts';
import {
  generateEsp32S3ArduinoFirmware,
  validateHardwarePinout,
  type CompiledAssetForFirmware,
} from './src/server/firmware.ts';
import { querySystemLogs, subscribeLogs, writeSystemLog } from './src/server/logger.ts';
import {
  abortMultipartUpload,
  completeMultipartUpload,
  createPresignedPartUrls,
  createPresignedPutUrl,
  deleteObjectFromRustFs,
  deletePrefixFromRustFs,
  getBucketName,
  getObjectFromRustFs,
  getRustFsEndpoint,
  headObjectInRustFs,
  initiateMultipartUpload,
  isStorageConfigured,
  putObjectToRustFs,
} from './src/server/storage.ts';

const PORT = Number(process.env.PORT || 3000);
const MAX_KB_UPLOAD_BYTES = 50 * 1024 * 1024; // Legacy Multer route limit
const MAX_KB_PRESIGNED_BYTES = 200 * 1024 * 1024; // 200 MB via presigned multipart upload to RustFS
const MULTIPART_CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB S3 minimum multipart chunk size
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_KB_UPLOAD_BYTES },
});

function handleKbFileUpload(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File too large. Maximum allowed upload size is ${Math.round(MAX_KB_UPLOAD_BYTES / (1024 * 1024))} MB.`,
        });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
  });
}

const DEFAULT_ESP32S3_HARDWARE: HardwareConfig = {
  mic: {
    model: 'INMP441',
    bclkPin: 4,
    wsPin: 5,
    sdPin: 6,
    sampleRate: 16000,
  },
  dac: {
    model: 'PCM5102A',
    bclkPin: 15,
    lrckPin: 16,
    doutPin: 17,
    sampleRate: 24000,
  },
  display: {
    model: 'ST7735_128x128',
    mosiPin: 11,
    sclkPin: 12,
    csPin: 10,
    dcPin: 9,
    rstPin: 13,
    blPin: 21,
    sdaPin: 8,
    sclPin: 9,
    i2cAddress: '0x3C',
  },
  pttPin: 1,
  audioTestPin: 2,
  audioTestSineTone: 0,
  ledPin: 48,
  iotPins: [
    { name: 'relay_1', gpio: 14, type: 'digital_out' },
  ],
};

function chunkText(raw: string, requestedChunkSize = 800, requestedOverlap = 120): string[] {
  const clean = raw.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const chunkSize = Math.min(Math.max(Math.round(requestedChunkSize) || 800, 200), 3000);
  const overlap = Math.min(Math.max(Math.round(requestedOverlap) || 0, 0), Math.floor(chunkSize * 0.4));
  const chunks: string[] = [];
  let start = 0;

  while (start < clean.length) {
    const maxEnd = Math.min(start + chunkSize, clean.length);
    let end = maxEnd;

    // Prefer splitting cleanly on paragraph, newline, sentence, or whitespace boundaries
    if (maxEnd < clean.length) {
      const windowStart = start + Math.floor(chunkSize * 0.55);
      const searchWindow = clean.slice(windowStart, maxEnd);
      const paraBreak = searchWindow.lastIndexOf('\n\n');
      const lineBreak = searchWindow.lastIndexOf('\n');
      const sentenceBreak = Math.max(
        searchWindow.lastIndexOf('. '),
        searchWindow.lastIndexOf('! '),
        searchWindow.lastIndexOf('? ')
      );
      const wordBreak = searchWindow.lastIndexOf(' ');

      if (paraBreak >= 0) {
        end = windowStart + paraBreak + 2;
      } else if (lineBreak >= 0) {
        end = windowStart + lineBreak + 1;
      } else if (sentenceBreak >= 0) {
        end = windowStart + sentenceBreak + 2;
      } else if (wordBreak >= 0) {
        end = windowStart + wordBreak + 1;
      }
    }

    const slice = clean.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;

    const nextStart = Math.max(end - overlap, start + 1);
    start = nextStart;
  }

  return chunks;
}

async function extractDocumentText(buffer: Buffer, filename: string, mimeType: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf' || mimeType === 'application/pdf') {
    const parser = new PDFParse({ data: buffer });
    const parsed = (await parser.getText()) as unknown;
    const text =
      typeof parsed === 'string'
        ? parsed
        : ((parsed as { text?: string })?.text || '');
    await parser.destroy?.();
    return text;
  }
  return buffer.toString('utf8');
}

async function persistDocumentChunks(params: {
  db: ReturnType<typeof getDb>;
  documentId: string;
  knowledgeBaseId: string;
  textChunks: string[];
}): Promise<void> {
  const { db, documentId, knowledgeBaseId, textChunks } = params;
  const maxEmbedded = Math.min(textChunks.length, 25);
  const embeddings: Array<number[] | null> = Array(textChunks.length).fill(null);

  // Generate embeddings in small concurrent batches for speed without overloading API
  for (let i = 0; i < maxEmbedded; i += 5) {
    const batchIndices = Array.from({ length: Math.min(5, maxEmbedded - i) }, (_, k) => i + k);
    const batchResults = await Promise.all(batchIndices.map((idx) => embedTextForKb(textChunks[idx])));
    batchIndices.forEach((idx, pos) => {
      embeddings[idx] = batchResults[pos];
    });
  }

  // Batch insert chunks (50 rows per query)
  for (let i = 0; i < textChunks.length; i += 50) {
    const slice = textChunks.slice(i, i + 50).map((content, offset) => {
      const chunkIndex = i + offset;
      return {
        documentId,
        knowledgeBaseId,
        chunkIndex,
        content,
        embedding: embeddings[chunkIndex],
        tokenCount: Math.ceil(content.length / 4),
      };
    });
    await db.insert(kbChunks).values(slice);
  }
}

function getBackendOrigin(req: express.Request): string {
  if (process.env.APP_URL && !process.env.APP_URL.includes('MY_APP_URL')) {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function sanitizeObjectSegment(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.') || 'file';
}

function audioExtensionFromMime(mimeType: string | null | undefined): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  return 'webm';
}

function sanitizeMcpConfigForClient(cfg?: Partial<McpServerConfig> | null) {
  return {
    transport: cfg?.transport || 'streamable-http',
    authType: cfg?.authType || 'none',
    apiKeyHeader: cfg?.apiKeyHeader || 'X-API-Key',
    username: cfg?.username || '',
    hasAuthSecret: Boolean(cfg?.authSecretEnc),
    authSecretHint: cfg?.authSecretHint || null,
    customHeaders: cfg?.customHeaders || {},
    timeoutMs: cfg?.timeoutMs || 8000,
  };
}

function sanitizeCustomLlmForClient(row: typeof customLlmProviders.$inferSelect) {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    baseUrl: row.baseUrl,
    modelId: row.modelId,
    hasApiKey: Boolean(row.apiKeyEnc),
    apiKeyHint: row.apiKeyHint || null,
    hasExtraHeaders: Boolean(row.extraHeadersEnc),
    temperature: row.temperature,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseOptionalJsonHeaders(raw: unknown): Record<string, string> | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Custom headers must be a JSON object of key/value strings.');
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (k.trim() && v !== undefined && v !== null) {
      clean[k.trim()] = String(v);
    }
  }
  return clean;
}

const GITHUB_FIRMWARE_REPO_URL = 'https://github.com/Muhammad-Yunus/DialogMachineFirmware';
const GITHUB_FIRMWARE_ZIP_URL =
  'https://codeload.github.com/Muhammad-Yunus/DialogMachineFirmware/zip/refs/heads/main';

async function createFallbackFirmwareZipBuffer(params: {
  boardId: string;
  sourceCode: string;
  configHeader: string;
  uiHeader: string;
  buildLog: string;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', (err: Error) => reject(err));

    const safeBoard = sanitizeObjectSegment(params.boardId);
    const folder = `DialogMachineFirmware-${safeBoard}`;
    archive.append(params.sourceCode, { name: `${folder}/src/main.cpp` });
    archive.append(params.configHeader, { name: `${folder}/src/config.h` });
    archive.append(params.uiHeader, { name: `${folder}/src/ui_layout.h` });
    archive.append(params.buildLog, { name: `${folder}/build.log` });
    archive.append(
      `[env:esp32-s3-devkitc-1]\nplatform = espressif32@6.9.0\nboard = esp32-s3-devkitc-1\nframework = arduino\nmonitor_speed = 115200\nboard_build.arduino.memory_type = qio_qspi\nbuild_flags =\n  -DBOARD_HAS_PSRAM\n  -DARDUINO_USB_MODE=1\n  -DARDUINO_USB_CDC_ON_BOOT=0\nlib_deps =\n  bblanchon/ArduinoJson@^7.2.1\n  adafruit/Adafruit GFX Library@^1.11.11\n  adafruit/Adafruit ST7735 and ST7789 Library@^1.10.4\n  adafruit/Adafruit SSD1306@^2.5.13\n  adafruit/Adafruit SH110X@^2.1.11\n`,
      { name: `${folder}/platformio.ini` }
    );
    void archive.finalize();
  });
}

async function createFirmwareZipBuffer(params: {
  boardId: string;
  sourceCode: string;
  configHeader: string;
  uiHeader: string;
  hasCustomDisplayLayout: boolean;
  buildLog: string;
}): Promise<{
  zipBuffer: Buffer;
  mainCpp: string;
  uiHeaderUsed: string;
  hydratedFromGithub: boolean;
  githubNote: string;
}> {
  const safeBoard = sanitizeObjectSegment(params.boardId);
  const targetRoot = `DialogMachineFirmware-${safeBoard}`;

  try {
    const resp = await fetch(GITHUB_FIRMWARE_ZIP_URL, {
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'DialogMachine-Console/2.6.0',
      },
    });
    if (!resp.ok) {
      throw new Error(`GitHub archive HTTP ${resp.status}`);
    }

    const rawBytes = Buffer.from(await resp.arrayBuffer());
    const sourceZip = await JSZip.loadAsync(rawBytes);
    const outZip = new JSZip();

    let repoPrefix = '';
    const allNames = Object.keys(sourceZip.files);
    if (allNames.length > 0) {
      const firstSlash = allNames[0].indexOf('/');
      if (firstSlash > 0) {
        repoPrefix = allNames[0].slice(0, firstSlash + 1);
      }
    }

    let extractedMainCpp = params.sourceCode;
    let repoUiLayout = params.uiHeader;

    for (const [entryName, entry] of Object.entries(sourceZip.files)) {
      if (entry.dir) continue;
      const relPath = repoPrefix && entryName.startsWith(repoPrefix)
        ? entryName.slice(repoPrefix.length)
        : entryName;
      if (!relPath || relPath.includes('..')) continue;

      const content = await entry.async('nodebuffer');
      if (relPath === 'src/main.cpp') {
        extractedMainCpp = content.toString('utf8');
      }
      if (relPath === 'src/ui_layout.h') {
        repoUiLayout = content.toString('utf8');
      }

      // Skip old generated config.h if any; we always write the configured src/config.h below
      if (relPath === 'src/config.h') continue;
      if (relPath === 'src/ui_layout.h' && params.hasCustomDisplayLayout) continue;

      outZip.file(`${targetRoot}/${relPath}`, content);
    }

    const uiHeaderUsed = params.hasCustomDisplayLayout ? params.uiHeader : repoUiLayout;
    const finalLog = `${params.buildLog}\n[GIT] Hydrated project template from ${GITHUB_FIRMWARE_REPO_URL} (main)\n[GIT] Injected configured src/config.h${params.hasCustomDisplayLayout ? ' & compiled custom src/ui_layout.h' : ' (preserved repo default src/ui_layout.h)'}`;

    outZip.file(`${targetRoot}/src/config.h`, params.configHeader);
    outZip.file(`${targetRoot}/src/ui_layout.h`, uiHeaderUsed);
    outZip.file(`${targetRoot}/build.log`, finalLog);

    const zipBuffer = await outZip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });

    return {
      zipBuffer,
      mainCpp: extractedMainCpp,
      uiHeaderUsed,
      hydratedFromGithub: true,
      githubNote: finalLog,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const fallbackLog = `${params.buildLog}\n[WARN] GitHub template fetch fallback (${errMsg}); bundled built-in PlatformIO project.`;
    const zipBuffer = await createFallbackFirmwareZipBuffer({
      boardId: params.boardId,
      sourceCode: params.sourceCode,
      configHeader: params.configHeader,
      uiHeader: params.uiHeader,
      buildLog: fallbackLog,
    });
    return {
      zipBuffer,
      mainCpp: params.sourceCode,
      uiHeaderUsed: params.uiHeader,
      hydratedFromGithub: false,
      githubNote: fallbackLog,
    };
  }
}

async function startServer() {
  const dbReady = await ensureDatabaseReady();
  console.log('[DialogMachine] Server boot. DB configured:', isDbConfigured(), 'ready:', dbReady);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // =========================================================================
  // Health & Bootstrap Status
  // =========================================================================
  app.get('/api/health', async (_req, res) => {
    const status = getDbInitStatus();
    if (!status.ready && status.configured) {
      await ensureDatabaseReady();
    }
    const updated = getDbInitStatus();
    let hasUsers = false;
    if (updated.ready) {
      try {
        const db = getDb();
        const existing = await db.select({ id: users.id }).from(users).limit(1);
        hasUsers = existing.length > 0;
      } catch {
        hasUsers = false;
      }
    }
    res.json({
      ok: updated.ready,
      dbConfigured: updated.configured,
      dbReady: updated.ready,
      dbError: updated.error,
      storageConfigured: isStorageConfigured(),
      hasUsers,
    });
  });

  // =========================================================================
  // User Authentication Routes (Strictly separate from Device JWT)
  // =========================================================================
  app.post('/api/auth/register', async (req, res) => {
    try {
      if (!isDbConfigured()) {
        res.status(503).json({
          error:
            'DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD are not configured. Add them in Settings > Secrets.',
        });
        return;
      }
      await ensureDatabaseReady();
      const db = getDb();

      const email = String(req.body?.email || '').trim().toLowerCase();
      const name = String(req.body?.name || '').trim();
      const password = String(req.body?.password || '');

      if (!email || !email.includes('@') || !name || password.length < 6) {
        res.status(400).json({
          error: 'Valid email, display name, and password (min 6 characters) are required.',
        });
        return;
      }

      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const existingUsersCount = await db.select({ id: users.id }).from(users).limit(1);
      const role = existingUsersCount.length === 0 ? 'admin' : 'operator';

      const [createdUser] = await db
        .insert(users)
        .values({
          email,
          name,
          passwordHash: hashPassword(password),
          role,
        })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          language: users.language,
          theme: users.theme,
        });

      // Seed initial starter Agent for the newly registered user
      const [starterAgent] = await db
        .insert(agents)
        .values({
          userId: createdUser.id,
          name: 'Smart Embedded Agent',
          avatarColor: 'rose',
          language: 'Indonesian',
          voiceId: 'id-male',
          voiceName: 'Suara Laki-laki Indonesia (Male)',
          roleIntro:
            '# Role: Embedded Systems & Edge AI Mentor\n\n## Karakter\nSuara yang tenang, analitis, dan jelas dalam bahasa Indonesia atau Inggris. Fokus membantu proyek perangkat keras embedded, sensor I2S, IoT GPIO, dan automasi.',
          customizeRole: true,
          llmModel: 'gemini-4-hydrogen',
          sttModel: 'gemini-3.5-transcribe',
          ttsModel: 'gemini-3.8-flash-lite-tts',
          mcpToken: crypto.randomBytes(24).toString('hex'),
          officialServices: {
            weather: true,
            music: true,
            knowledgeBase: true,
            webSearch: false,
            iotControl: true,
          },
        })
        .returning();

      await db.insert(agentMemories).values({
        agentId: starterAgent.id,
        memoryKey: 'hardware_profile',
        content: 'Embedded voice node with INMP441 I2S Mic, PCM5102A DAC, and ST7735 128x128 TFT / OLED 128x64',
      });

      const token = signUserJwt({
        id: createdUser.id,
        email: createdUser.email,
        role: createdUser.role,
      });

      await writeSystemLog({
        userId: createdUser.id,
        category: 'AUTH',
        message: `Registered user account ${createdUser.email} (${createdUser.role})`,
      });

      res.status(201).json({ user: createdUser, token });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Registration failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      if (!isDbConfigured()) {
        res.status(503).json({
          error:
            'DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD are not configured. Add them in Settings > Secrets.',
        });
        return;
      }
      await ensureDatabaseReady();
      const db = getDb();

      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = signUserJwt({ id: user.id, email: user.email, role: user.role });

      await writeSystemLog({
        userId: user.id,
        category: 'AUTH',
        message: `User signed in: ${user.email}`,
      });

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          language: user.language,
          theme: user.theme,
        },
        token,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed.' });
    }
  });

  app.get('/api/auth/me', requireUserAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch('/api/auth/preferences', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const language = req.body?.language ? String(req.body.language) : undefined;
      const theme = req.body?.theme ? String(req.body.theme) : undefined;
      const [updated] = await db
        .update(users)
        .set({
          ...(language ? { language } : {}),
          ...(theme ? { theme } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, req.user!.id))
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          language: users.language,
          theme: users.theme,
        });
      res.json({ user: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update preferences.' });
    }
  });

  // =========================================================================
  // Voices & Voice Cloning
  // =========================================================================
  app.get('/api/voices', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const userCloned = await db
        .select({
          id: clonedVoices.id,
          name: clonedVoices.name,
          language: clonedVoices.language,
          gender: clonedVoices.gender,
          baseVoice: clonedVoices.baseVoice,
          stylePrompt: clonedVoices.stylePrompt,
          sampleMimeType: clonedVoices.sampleMimeType,
          sampleStorageKey: clonedVoices.sampleStorageKey,
          createdAt: clonedVoices.createdAt,
        })
        .from(clonedVoices)
        .where(eq(clonedVoices.userId, req.user!.id))
        .orderBy(desc(clonedVoices.createdAt));

      res.json({
        builtin: BUILTIN_VOICES,
        cloned: userCloned,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load voices.' });
    }
  });

  app.post('/api/voices/preview', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const text = String(req.body?.text || 'Halo, saya DialogMachine, asisten AI perangkat keras embedded Anda.');
      const voiceId = String(req.body?.voiceId || 'id-male');
      const replySpeed = typeof req.body?.replySpeed === 'number' ? req.body.replySpeed : 50;
      const replyPitch = typeof req.body?.replyPitch === 'number' ? req.body.replyPitch : 50;

      const builtin = findBuiltinVoice(voiceId);
      let prebuiltVoice: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr' = builtin?.prebuiltVoice || 'Charon';
      let stylePrompt = builtin?.style || '';
      let useVoiceDesignModel = false;

      if (!builtin) {
        const db = getDb();
        const [cloned] = await db
          .select()
          .from(clonedVoices)
          .where(and(eq(clonedVoices.id, voiceId), eq(clonedVoices.userId, req.user!.id)))
          .limit(1);
        if (cloned) {
          prebuiltVoice = (cloned.baseVoice as 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr') || 'Charon';
          stylePrompt = cloned.stylePrompt;
          useVoiceDesignModel = true;
        }
      }

      const audio = await synthesizeSpeechWithGemini({
        text,
        voiceName: prebuiltVoice,
        stylePrompt,
        replySpeed,
        replyPitch,
        useVoiceDesignModel,
        userId: req.user!.id,
      });

      res.json(audio);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Voice preview failed.' });
    }
  });

  app.post('/api/voices/presign-sample', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isStorageConfigured()) {
        res.status(503).json({
          error:
            'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
        });
        return;
      }
      const mimeType = String(req.body?.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      const voiceId = crypto.randomUUID();
      const ext = audioExtensionFromMime(mimeType);
      const storageKey = `voices/${req.user!.id}/${voiceId}.${ext}`;
      const presignedUrl = await createPresignedPutUrl({
        key: storageKey,
        contentType: mimeType,
        expiresInSeconds: 900,
      });
      res.json({ voiceId, storageKey, presignedUrl, mimeType });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to presign voice upload.' });
    }
  });

  app.post('/api/voices/clone', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || '').trim();
      const language = String(req.body?.language || 'Indonesian').trim();
      const gender = String(req.body?.gender || 'Male').trim();
      const baseVoice = String(req.body?.baseVoice || (gender === 'Female' ? 'Kore' : 'Charon'));
      const customNotes = String(req.body?.stylePrompt || '').trim();
      const providedVoiceId = req.body?.voiceId ? String(req.body.voiceId).trim() : '';
      const providedStorageKey = req.body?.sampleStorageKey ? String(req.body.sampleStorageKey).trim() : null;
      const sampleAudioBase64 = req.body?.sampleAudioBase64 ? String(req.body.sampleAudioBase64) : null;
      const sampleMimeType = req.body?.sampleMimeType ? String(req.body.sampleMimeType) : null;

      if (!name) {
        res.status(400).json({ error: 'Voice name is required.' });
        return;
      }

      const voiceId = providedVoiceId || crypto.randomUUID();
      let sampleStorageKey: string | null = null;
      let audioBase64ForAnalysis: string | null = sampleAudioBase64;

      if (providedStorageKey) {
        const expectedPrefix = `voices/${req.user!.id}/`;
        if (!providedStorageKey.startsWith(expectedPrefix) || providedStorageKey.includes('..')) {
          res.status(403).json({ error: 'Invalid or unauthorized voice sample storage key.' });
          return;
        }
        sampleStorageKey = providedStorageKey;
        if (!audioBase64ForAnalysis) {
          try {
            const obj = await getObjectFromRustFs(providedStorageKey);
            if (obj.buffer.length <= 12 * 1024 * 1024) {
              audioBase64ForAnalysis = obj.buffer.toString('base64');
            }
          } catch (err) {
            res.status(400).json({
              error: err instanceof Error ? err.message : 'Uploaded voice sample not found in RustFS.',
            });
            return;
          }
        }
      } else if (sampleAudioBase64) {
        if (!isStorageConfigured()) {
          res.status(503).json({
            error:
              'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
          });
          return;
        }
        const ext = audioExtensionFromMime(sampleMimeType);
        const key = `voices/${req.user!.id}/${voiceId}.${ext}`;
        await putObjectToRustFs({
          key,
          body: Buffer.from(sampleAudioBase64, 'base64'),
          contentType: sampleMimeType || 'audio/webm',
        });
        sampleStorageKey = key;
      }

      let derivedStyle = customNotes;
      if (audioBase64ForAnalysis && sampleMimeType) {
        try {
          const analyzed = await analyzeVoiceSample({
            audioBase64: audioBase64ForAnalysis,
            mimeType: sampleMimeType,
            name,
            language,
          });
          derivedStyle = customNotes ? `${analyzed} (${customNotes})` : analyzed;
        } catch (err) {
          derivedStyle = customNotes || `Expressive ${language} ${gender} voice persona`;
          await writeSystemLog({
            userId: req.user!.id,
            level: 'WARN',
            category: 'TTS',
            message: `Audio sample analysis fallback for voice "${name}": ${err instanceof Error ? err.message : 'err'}`,
          });
        }
      } else if (!derivedStyle) {
        derivedStyle = `Natural, clear ${language} ${gender} persona`;
      }

      const [created] = await db
        .insert(clonedVoices)
        .values({
          id: voiceId,
          userId: req.user!.id,
          name,
          language,
          gender,
          baseVoice,
          stylePrompt: derivedStyle,
          sampleMimeType,
          sampleStorageKey,
        })
        .returning({
          id: clonedVoices.id,
          name: clonedVoices.name,
          language: clonedVoices.language,
          gender: clonedVoices.gender,
          baseVoice: clonedVoices.baseVoice,
          stylePrompt: clonedVoices.stylePrompt,
          sampleMimeType: clonedVoices.sampleMimeType,
          sampleStorageKey: clonedVoices.sampleStorageKey,
          createdAt: clonedVoices.createdAt,
        });

      await writeSystemLog({
        userId: req.user!.id,
        category: 'TTS',
        message: `Created cloned voice profile "${name}" (${language})${sampleStorageKey ? ' [presigned sample stored in RustFS]' : ''}`,
      });

      res.status(201).json({ voice: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Voice cloning failed.' });
    }
  });

  app.get('/api/voices/:id/sample', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [voice] = await db
        .select()
        .from(clonedVoices)
        .where(and(eq(clonedVoices.id, req.params.id), eq(clonedVoices.userId, req.user!.id)))
        .limit(1);
      if (!voice || !voice.sampleStorageKey) {
        res.status(404).json({ error: 'Voice sample not found.' });
        return;
      }
      const obj = await getObjectFromRustFs(voice.sampleStorageKey);
      res.setHeader('Content-Type', voice.sampleMimeType || obj.contentType);
      res.send(obj.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch voice sample.' });
    }
  });

  app.delete('/api/voices/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(clonedVoices)
        .where(and(eq(clonedVoices.id, req.params.id), eq(clonedVoices.userId, req.user!.id)))
        .limit(1);
      if (existing?.sampleStorageKey) {
        await deleteObjectFromRustFs(existing.sampleStorageKey);
      }
      await db
        .delete(clonedVoices)
        .where(and(eq(clonedVoices.id, req.params.id), eq(clonedVoices.userId, req.user!.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete voice.' });
    }
  });

  // =========================================================================
  // Custom 3rd-Party OpenAI-Compatible Language Model Providers (Encrypted)
  // =========================================================================
  app.get('/api/llm-providers', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(customLlmProviders)
        .where(eq(customLlmProviders.userId, req.user!.id))
        .orderBy(desc(customLlmProviders.createdAt));

      res.json({ providers: rows.map(sanitizeCustomLlmForClient) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load custom LLM providers.' });
    }
  });

  app.post('/api/llm-providers', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || '').trim();
      const baseUrl = String(req.body?.baseUrl || '').trim().replace(/\/$/, '');
      const modelId = String(req.body?.modelId || '').trim();
      const apiKey = String(req.body?.apiKey || '').trim();
      const temperature = Math.min(Math.max(Number(req.body?.temperature ?? 70), 0), 200);

      if (!name || !baseUrl || !modelId) {
        res.status(400).json({ error: 'Display name, Base URL, and Model ID are required.' });
        return;
      }

      validateSafeExternalUrl(baseUrl, 'OpenAI-compatible Base URL');

      let extraHeadersEnc: string | null = null;
      if (req.body?.extraHeadersJson) {
        const cleanHeaders = parseOptionalJsonHeaders(req.body.extraHeadersJson);
        if (cleanHeaders && Object.keys(cleanHeaders).length > 0) {
          extraHeadersEnc = encryptSecret(JSON.stringify(cleanHeaders));
        }
      }

      const [created] = await db
        .insert(customLlmProviders)
        .values({
          userId: req.user!.id,
          name,
          baseUrl,
          modelId,
          apiKeyEnc: apiKey ? encryptSecret(apiKey) : null,
          apiKeyHint: apiKey ? maskSecretHint(apiKey) : null,
          extraHeadersEnc,
          temperature,
        })
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        category: 'LLM',
        message: `Added custom OpenAI-compatible LLM provider "${name}" (${modelId})`,
      });

      res.status(201).json({ provider: sanitizeCustomLlmForClient(created) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add custom LLM provider.' });
    }
  });

  app.patch('/api/llm-providers/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(customLlmProviders)
        .where(and(eq(customLlmProviders.id, req.params.id), eq(customLlmProviders.userId, req.user!.id)))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Custom LLM provider not found.' });
        return;
      }

      const b = req.body || {};
      const nextBaseUrl = b.baseUrl !== undefined ? String(b.baseUrl).trim().replace(/\/$/, '') : existing.baseUrl;
      validateSafeExternalUrl(nextBaseUrl, 'OpenAI-compatible Base URL');

      let apiKeyEnc = existing.apiKeyEnc;
      let apiKeyHint = existing.apiKeyHint;
      if (b.clearApiKey) {
        apiKeyEnc = null;
        apiKeyHint = null;
      } else if (typeof b.apiKey === 'string' && b.apiKey.trim()) {
        apiKeyEnc = encryptSecret(b.apiKey.trim());
        apiKeyHint = maskSecretHint(b.apiKey.trim());
      }

      let extraHeadersEnc = existing.extraHeadersEnc;
      if (b.extraHeadersJson !== undefined) {
        if (!b.extraHeadersJson) {
          extraHeadersEnc = null;
        } else {
          const clean = parseOptionalJsonHeaders(b.extraHeadersJson);
          extraHeadersEnc = clean && Object.keys(clean).length > 0 ? encryptSecret(JSON.stringify(clean)) : null;
        }
      }

      const [updated] = await db
        .update(customLlmProviders)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          baseUrl: nextBaseUrl,
          ...(b.modelId !== undefined ? { modelId: String(b.modelId).trim() } : {}),
          ...(b.temperature !== undefined
            ? { temperature: Math.min(Math.max(Number(b.temperature), 0), 200) }
            : {}),
          apiKeyEnc,
          apiKeyHint,
          extraHeadersEnc,
          updatedAt: new Date(),
        })
        .where(and(eq(customLlmProviders.id, existing.id), eq(customLlmProviders.userId, req.user!.id)))
        .returning();

      res.json({ provider: sanitizeCustomLlmForClient(updated) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update custom LLM provider.' });
    }
  });

  app.delete('/api/llm-providers/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const targetModelRef = `custom:${req.params.id}`;
      await db
        .delete(customLlmProviders)
        .where(and(eq(customLlmProviders.id, req.params.id), eq(customLlmProviders.userId, req.user!.id)));

      await db
        .update(agents)
        .set({ llmModel: 'gemini-4-hydrogen', updatedAt: new Date() })
        .where(and(eq(agents.userId, req.user!.id), eq(agents.llmModel, targetModelRef)));

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete custom LLM provider.' });
    }
  });

  app.post('/api/llm-providers/test', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    const start = Date.now();
    try {
      const db = getDb();
      let baseUrl = String(req.body?.baseUrl || '').trim().replace(/\/$/, '');
      let modelId = String(req.body?.modelId || '').trim();
      let apiKey = String(req.body?.apiKey || '').trim();
      let extraHeaders: Record<string, string> = {};

      if (req.body?.providerId) {
        const [saved] = await db
          .select()
          .from(customLlmProviders)
          .where(
            and(
              eq(customLlmProviders.id, String(req.body.providerId)),
              eq(customLlmProviders.userId, req.user!.id)
            )
          )
          .limit(1);
        if (saved) {
          if (!baseUrl) baseUrl = saved.baseUrl;
          if (!modelId) modelId = saved.modelId;
          if (!apiKey && saved.apiKeyEnc) apiKey = decryptSecret(saved.apiKeyEnc) || '';
          if (saved.extraHeadersEnc) {
            const rawExtra = decryptSecret(saved.extraHeadersEnc);
            if (rawExtra) extraHeaders = parseOptionalJsonHeaders(rawExtra) || {};
          }
        }
      }

      if (req.body?.extraHeadersJson) {
        extraHeaders = parseOptionalJsonHeaders(req.body.extraHeadersJson) || {};
      }

      if (!baseUrl || !modelId) {
        res.status(400).json({ error: 'Base URL and Model ID are required to test connection.' });
        return;
      }

      const safeUrl = validateSafeExternalUrl(baseUrl, 'OpenAI-compatible Base URL');
      const endpoint = `${safeUrl.toString().replace(/\/$/, '')}/chat/completions`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...extraHeaders,
      };
      if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          max_tokens: 16,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 180) || resp.statusText}`);
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const replyPreview = (data.choices?.[0]?.message?.content || 'OK').trim();

      res.json({
        ok: true,
        latencyMs: Date.now() - start,
        model: modelId,
        replyPreview,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Connection test failed.' });
    }
  });

  // =========================================================================
  // Agents CRUD, Memory, Speaker Recognition, MCP & Live Simulator
  // =========================================================================
  app.get('/api/agents', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const userAgents = await db
        .select()
        .from(agents)
        .where(eq(agents.userId, req.user!.id))
        .orderBy(desc(agents.createdAt));

      const userDevices = await db
        .select()
        .from(devices)
        .where(eq(devices.userId, req.user!.id));

      const userClonedVoices = await db
        .select({
          id: clonedVoices.id,
          name: clonedVoices.name,
          language: clonedVoices.language,
          gender: clonedVoices.gender,
        })
        .from(clonedVoices)
        .where(eq(clonedVoices.userId, req.user!.id));
      const clonedMap = new Map(userClonedVoices.map((v) => [v.id, v]));

      const enriched = await Promise.all(
        userAgents.map(async (agent) => {
          const memories = await db
            .select()
            .from(agentMemories)
            .where(eq(agentMemories.agentId, agent.id))
            .orderBy(desc(agentMemories.createdAt));

          const rawSpeakers = await db
            .select({
              id: agentSpeakers.id,
              agentId: agentSpeakers.agentId,
              clonedVoiceId: agentSpeakers.clonedVoiceId,
              name: agentSpeakers.name,
              description: agentSpeakers.description,
              createdAt: agentSpeakers.createdAt,
            })
            .from(agentSpeakers)
            .where(eq(agentSpeakers.agentId, agent.id))
            .orderBy(desc(agentSpeakers.createdAt));

          const speakers = rawSpeakers.map((s) => {
            const linkedVoice = s.clonedVoiceId ? clonedMap.get(s.clonedVoiceId) : undefined;
            return {
              ...s,
              clonedVoiceName: linkedVoice?.name || null,
              clonedVoiceLanguage: linkedVoice?.language || null,
              clonedVoiceGender: linkedVoice?.gender || null,
            };
          });

          const boundDevices = userDevices.filter((d) => d.agentId === agent.id);
          return {
            ...agent,
            mcpConfig: sanitizeMcpConfigForClient(agent.mcpConfig),
            deviceCount: boundDevices.length,
            devices: boundDevices.map(({ deviceTokenHash: _h, ...rest }) => rest),
            memories,
            speakers,
          };
        })
      );

      res.json({ agents: enriched });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load agents.' });
    }
  });

  app.post('/api/agents', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || 'New Agent').trim();
      const language = req.body?.language === 'English' ? 'English' : 'Indonesian';
      const defaultVoice =
        language === 'English'
          ? { id: 'en-male', name: 'English Male Voice' }
          : { id: 'id-male', name: 'Suara Laki-laki Indonesia (Male)' };
      const avatarColors = ['amber', 'rose', 'blue', 'emerald', 'indigo'];
      const avatarColor = avatarColors[Math.floor(Math.random() * avatarColors.length)];

      const [created] = await db
        .insert(agents)
        .values({
          userId: req.user!.id,
          name,
          avatarColor,
          language,
          voiceId: req.body?.voiceId || defaultVoice.id,
          voiceName: req.body?.voiceName || defaultVoice.name,
          roleIntro:
            req.body?.roleIntro ||
            `# Role: ${name}\nAsisten AI perangkat embedded yang ramah, cepat, dan membantu kontrol IoT maupun diskusi teknis.`,
          customizeRole: true,
          llmModel: req.body?.llmModel || 'gemini-4-hydrogen',
          sttModel: 'gemini-3.5-transcribe',
          ttsModel: 'gemini-3.8-flash-lite-tts',
          mcpToken: crypto.randomBytes(24).toString('hex'),
        })
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        agentId: created.id,
        category: 'SYSTEM',
        message: `Created agent "${created.name}" (${created.language})`,
      });

      res.status(201).json({
        agent: {
          ...created,
          mcpConfig: sanitizeMcpConfigForClient(created.mcpConfig),
          deviceCount: 0,
          devices: [],
          memories: [],
          speakers: [],
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create agent.' });
    }
  });

  app.patch('/api/agents/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const b = req.body || {};

      if (b.mcpExternalUrl) {
        validateSafeExternalUrl(String(b.mcpExternalUrl), 'External MCP Server URL');
      }

      let nextMcpConfig: McpServerConfig | undefined;
      if (b.mcpConfig && typeof b.mcpConfig === 'object') {
        const prevCfg = existing.mcpConfig || {
          transport: 'streamable-http',
          authType: 'none',
          apiKeyHeader: 'X-API-Key',
          timeoutMs: 8000,
        };
        const incoming = b.mcpConfig as {
          transport?: McpServerConfig['transport'];
          authType?: McpServerConfig['authType'];
          apiKeyHeader?: string;
          username?: string;
          authSecret?: string;
          clearAuthSecret?: boolean;
          customHeaders?: Record<string, string>;
          timeoutMs?: number;
        };
        const authType = incoming.authType || prevCfg.authType || 'none';
        let authSecretEnc = prevCfg.authSecretEnc ?? null;
        let authSecretHint = prevCfg.authSecretHint ?? null;

        if (authType === 'none' || incoming.clearAuthSecret) {
          authSecretEnc = null;
          authSecretHint = null;
        } else if (typeof incoming.authSecret === 'string' && incoming.authSecret.trim()) {
          const cleanSecret = incoming.authSecret.trim();
          authSecretEnc = encryptSecret(cleanSecret);
          authSecretHint = maskSecretHint(cleanSecret);
        }

        nextMcpConfig = {
          transport: incoming.transport || prevCfg.transport || 'streamable-http',
          authType,
          apiKeyHeader: (incoming.apiKeyHeader ?? prevCfg.apiKeyHeader ?? 'X-API-Key').trim() || 'X-API-Key',
          username: incoming.username ?? prevCfg.username ?? '',
          authSecretEnc,
          authSecretHint,
          customHeaders:
            incoming.customHeaders !== undefined
              ? parseOptionalJsonHeaders(incoming.customHeaders) || {}
              : prevCfg.customHeaders || {},
          timeoutMs: Math.min(Math.max(Number(incoming.timeoutMs ?? prevCfg.timeoutMs ?? 8000), 2000), 20000),
        };
      }

      const [updated] = await db
        .update(agents)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          ...(b.language !== undefined ? { language: String(b.language) } : {}),
          ...(b.voiceId !== undefined ? { voiceId: String(b.voiceId) } : {}),
          ...(b.voiceName !== undefined ? { voiceName: String(b.voiceName) } : {}),
          ...(b.roleIntro !== undefined ? { roleIntro: String(b.roleIntro) } : {}),
          ...(b.customizeRole !== undefined ? { customizeRole: Boolean(b.customizeRole) } : {}),
          ...(b.recognitionSpeed !== undefined ? { recognitionSpeed: Number(b.recognitionSpeed) } : {}),
          ...(b.replySpeed !== undefined ? { replySpeed: Number(b.replySpeed) } : {}),
          ...(b.replyPitch !== undefined ? { replyPitch: Number(b.replyPitch) } : {}),
          ...(b.llmModel !== undefined ? { llmModel: String(b.llmModel) } : {}),
          ...(b.sttModel !== undefined ? { sttModel: String(b.sttModel) } : {}),
          ...(b.ttsModel !== undefined ? { ttsModel: String(b.ttsModel) } : {}),
          ...(b.minorMode !== undefined ? { minorMode: Boolean(b.minorMode) } : {}),
          ...(b.memoryEnabled !== undefined ? { memoryEnabled: Boolean(b.memoryEnabled) } : {}),
          ...(b.officialServices !== undefined ? { officialServices: b.officialServices } : {}),
          ...(b.knowledgeBaseId !== undefined ? { knowledgeBaseId: b.knowledgeBaseId || null } : {}),
          ...(b.mcpExternalUrl !== undefined ? { mcpExternalUrl: b.mcpExternalUrl || null } : {}),
          ...(nextMcpConfig ? { mcpConfig: nextMcpConfig } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        agentId: updated.id,
        category: 'SYSTEM',
        message: `Updated configuration for agent "${updated.name}"`,
      });

      res.json({
        agent: {
          ...updated,
          mcpConfig: sanitizeMcpConfigForClient(updated.mcpConfig),
        },
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update agent.' });
    }
  });

  app.delete('/api/agents/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      await deletePrefixFromRustFs(`speakers/${req.user!.id}/${req.params.id}/`);
      await db
        .delete(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete agent.' });
    }
  });

  app.post('/api/agents/:id/memories', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const memoryKey = String(req.body?.memoryKey || 'note').trim();
      const content = String(req.body?.content || '').trim();
      if (!content) {
        res.status(400).json({ error: 'Memory content is required.' });
        return;
      }

      const [created] = await db
        .insert(agentMemories)
        .values({ agentId: agent.id, memoryKey, content })
        .returning();

      res.status(201).json({ memory: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add memory.' });
    }
  });

  app.delete('/api/agents/:id/memories/:memoryId', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }
      await db
        .delete(agentMemories)
        .where(and(eq(agentMemories.id, req.params.memoryId), eq(agentMemories.agentId, agent.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete memory.' });
    }
  });

  app.post('/api/agents/:id/speakers', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const clonedVoiceId = req.body?.clonedVoiceId ? String(req.body.clonedVoiceId).trim() : null;
      const description = String(req.body?.description || '').trim();

      let linkedVoice: typeof clonedVoices.$inferSelect | null = null;
      if (clonedVoiceId) {
        const [cv] = await db
          .select()
          .from(clonedVoices)
          .where(and(eq(clonedVoices.id, clonedVoiceId), eq(clonedVoices.userId, req.user!.id)))
          .limit(1);
        if (!cv) {
          res.status(404).json({ error: 'Selected cloned voice/speaker was not found.' });
          return;
        }
        linkedVoice = cv;
      }

      const name = String(req.body?.name || linkedVoice?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Please select a cloned voice/speaker from Voice Clone.' });
        return;
      }

      const speakerId = crypto.randomUUID();
      const sampleMimeType = req.body?.sampleMimeType
        ? String(req.body.sampleMimeType)
        : linkedVoice?.sampleMimeType || null;
      const sampleAudioBase64 = req.body?.sampleAudioBase64 ? String(req.body.sampleAudioBase64) : null;
      let sampleStorageKey: string | null = linkedVoice?.sampleStorageKey || null;

      if (sampleAudioBase64) {
        if (!isStorageConfigured()) {
          res.status(503).json({
            error:
              'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
          });
          return;
        }
        const ext = audioExtensionFromMime(sampleMimeType);
        const key = `speakers/${req.user!.id}/${agent.id}/${speakerId}.${ext}`;
        await putObjectToRustFs({
          key,
          body: Buffer.from(sampleAudioBase64, 'base64'),
          contentType: sampleMimeType || 'audio/webm',
        });
        sampleStorageKey = key;
      }

      const [created] = await db
        .insert(agentSpeakers)
        .values({
          id: speakerId,
          agentId: agent.id,
          clonedVoiceId: linkedVoice?.id || null,
          name,
          description,
          sampleMimeType,
          sampleStorageKey,
        })
        .returning({
          id: agentSpeakers.id,
          agentId: agentSpeakers.agentId,
          clonedVoiceId: agentSpeakers.clonedVoiceId,
          name: agentSpeakers.name,
          description: agentSpeakers.description,
          createdAt: agentSpeakers.createdAt,
        });

      res.status(201).json({
        speaker: {
          ...created,
          clonedVoiceName: linkedVoice?.name || null,
          clonedVoiceLanguage: linkedVoice?.language || null,
          clonedVoiceGender: linkedVoice?.gender || null,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add speaker.' });
    }
  });

  app.delete('/api/agents/:id/speakers/:speakerId', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(agentSpeakers)
        .where(and(eq(agentSpeakers.id, req.params.speakerId), eq(agentSpeakers.agentId, agent.id)))
        .limit(1);
      if (existing?.sampleStorageKey && existing.sampleStorageKey.startsWith('speakers/')) {
        await deleteObjectFromRustFs(existing.sampleStorageKey);
      }
      await db
        .delete(agentSpeakers)
        .where(and(eq(agentSpeakers.id, req.params.speakerId), eq(agentSpeakers.agentId, agent.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove speaker.' });
    }
  });

  app.post('/api/agents/:id/mcp/regenerate', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const newToken = crypto.randomBytes(24).toString('hex');
      const [updated] = await db
        .update(agents)
        .set({ mcpToken: newToken, updatedAt: new Date() })
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }
      res.json({ mcpToken: updated.mcpToken });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to regenerate MCP token.' });
    }
  });

  app.post('/api/agents/:id/mcp/test', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const targetUrl =
        req.body?.mcpExternalUrl !== undefined
          ? String(req.body.mcpExternalUrl || '').trim()
          : agent.mcpExternalUrl || '';
      const incomingCfg = (req.body?.mcpConfig || {}) as {
        transport?: McpServerConfig['transport'];
        authType?: McpServerConfig['authType'];
        apiKeyHeader?: string;
        username?: string;
        authSecret?: string;
        customHeaders?: Record<string, string>;
        timeoutMs?: number;
      };
      const mergedConfig: Partial<McpServerConfig> = {
        ...(agent.mcpConfig || {}),
        ...(incomingCfg.transport ? { transport: incomingCfg.transport } : {}),
        ...(incomingCfg.authType ? { authType: incomingCfg.authType } : {}),
        ...(incomingCfg.apiKeyHeader !== undefined ? { apiKeyHeader: incomingCfg.apiKeyHeader } : {}),
        ...(incomingCfg.username !== undefined ? { username: incomingCfg.username } : {}),
        ...(incomingCfg.customHeaders !== undefined ? { customHeaders: incomingCfg.customHeaders } : {}),
        ...(incomingCfg.timeoutMs !== undefined ? { timeoutMs: incomingCfg.timeoutMs } : {}),
      };

      const status = 'Connected';
      let toolsList: unknown[] = [];

      if (targetUrl) {
        const rpcRes = await callExternalMcpRpc({
          url: targetUrl,
          mcpConfig: mergedConfig,
          overrideSecret: incomingCfg.authSecret || null,
          method: 'tools/list',
          rpcParams: {},
        });
        const resultObj = (rpcRes.result || {}) as { tools?: unknown[] };
        toolsList = Array.isArray(resultObj.tools) ? resultObj.tools : [];
      } else {
        toolsList = [
          { name: 'control_iot_gpio', description: 'Control bound embedded device GPIO actuators' },
          { name: 'kb_search', description: 'Query bound Knowledge Base' },
          { name: 'memory_write', description: 'Persist agent context memory' },
        ];
      }

      await db
        .update(agents)
        .set({ mcpStatus: status, updatedAt: new Date() })
        .where(eq(agents.id, agent.id));

      await writeSystemLog({
        userId: req.user!.id,
        agentId: agent.id,
        category: 'MCP',
        message: `Verified MCP endpoint (${toolsList.length} tools discovered)`,
      });

      res.json({ status, tools: toolsList });
    } catch (err) {
      const db = getDb();
      await db
        .update(agents)
        .set({ mcpStatus: 'Not Connected', updatedAt: new Date() })
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)));
      res.status(400).json({
        status: 'Not Connected',
        error: err instanceof Error ? err.message : 'MCP check failed.',
      });
    }
  });

  // =========================================================================
  // Conversations & Real Interactive Voice/Text Simulator
  // =========================================================================
  app.get('/api/agents/:id/conversations', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const convs = await db
        .select()
        .from(conversations)
        .where(eq(conversations.agentId, agent.id))
        .orderBy(desc(conversations.updatedAt));

      const enriched = await Promise.all(
        convs.map(async (c) => {
          const msgs = await db
            .select()
            .from(messages)
            .where(eq(messages.conversationId, c.id))
            .orderBy(messages.createdAt);
          return { ...c, messages: msgs };
        })
      );

      res.json({ conversations: enriched });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load conversations.' });
    }
  });

  app.post('/api/agents/:id/conversations', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [agent] = await db
        .select()
        .from(agents)
        .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found.' });
        return;
      }

      const title = String(req.body?.title || new Date().toLocaleString('en-US')).trim();
      const [created] = await db
        .insert(conversations)
        .values({
          agentId: agent.id,
          title,
          modelUsed: agent.llmModel,
        })
        .returning();

      res.status(201).json({ conversation: { ...created, messages: [] } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create conversation.' });
    }
  });

  app.post(
    '/api/agents/:id/conversations/:convId/turn',
    requireUserAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = getDb();
        const [agent] = await db
          .select()
          .from(agents)
          .where(and(eq(agents.id, req.params.id), eq(agents.userId, req.user!.id)))
          .limit(1);
        if (!agent) {
          res.status(404).json({ error: 'Agent not found.' });
          return;
        }

        const [conv] = await db
          .select()
          .from(conversations)
          .where(and(eq(conversations.id, req.params.convId), eq(conversations.agentId, agent.id)))
          .limit(1);
        if (!conv) {
          res.status(404).json({ error: 'Conversation not found.' });
          return;
        }

        let userText = String(req.body?.text || '').trim();
        const audioBase64 = req.body?.audioBase64 ? String(req.body.audioBase64) : null;
        const mimeType = String(req.body?.mimeType || 'audio/webm');
        const wantTts = req.body?.wantTts !== false;
        const requestedDeviceId = req.body?.deviceId ? String(req.body.deviceId) : conv.deviceId;

        if (requestedDeviceId) {
          const [ownedDev] = await db
            .select({ id: devices.id })
            .from(devices)
            .where(and(eq(devices.id, requestedDeviceId), eq(devices.userId, req.user!.id)))
            .limit(1);
          if (!ownedDev) {
            res.status(404).json({ error: 'Selected target device not found.' });
            return;
          }
        }

        let sttMs = 0;
        if (!userText && audioBase64) {
          const sttStart = Date.now();
          userText = await transcribeAudioWithGemini({
            audioBase64,
            mimeType,
            language: agent.language,
            userId: req.user!.id,
            agentId: agent.id,
          });
          sttMs = Date.now() - sttStart;
        }

        if (!userText) {
          res.status(400).json({ error: 'Either text or spoken audio is required.' });
          return;
        }

        const priorMsgs = await db
          .select()
          .from(messages)
          .where(eq(messages.conversationId, conv.id))
          .orderBy(messages.createdAt);

        const [savedUserMsg] = await db
          .insert(messages)
          .values({
            conversationId: conv.id,
            role: 'user',
            content: userText,
            audioTranscript: audioBase64 ? userText : null,
          })
          .returning();

        const turnResult = await runAgentTurn({
          agent,
          deviceId: requestedDeviceId || undefined,
          history: priorMsgs
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({
              role: m.role as 'user' | 'assistant',
              content: m.content,
            })),
          userText,
        });

        const [savedAssistantMsg] = await db
          .insert(messages)
          .values({
            conversationId: conv.id,
            role: 'assistant',
            content: turnResult.replyText,
            toolCalls: turnResult.toolCalls.length > 0 ? turnResult.toolCalls : null,
            latencyMs: turnResult.latencyMs,
          })
          .returning();

        // Update conversation title on first turn if timestamp-like
        const nextTitle =
          priorMsgs.length === 0 ? userText.slice(0, 40) : conv.title;

        await db
          .update(conversations)
          .set({ title: nextTitle, updatedAt: new Date() })
          .where(eq(conversations.id, conv.id));

        await db
          .update(agents)
          .set({ lastConversationAt: new Date(), updatedAt: new Date() })
          .where(eq(agents.id, agent.id));

        let ttsAudio: { wavBase64: string; mimeType: string } | null = null;
        let ttsMs = 0;
        if (wantTts) {
          try {
            const ttsStart = Date.now();
            const builtin = findBuiltinVoice(agent.voiceId);
            let prebuiltVoice: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr' =
              builtin?.prebuiltVoice || 'Charon';
            let stylePrompt = builtin?.style || '';
            let useVoiceDesignModel = false;

            if (!builtin) {
              const [cloned] = await db
                .select()
                .from(clonedVoices)
                .where(and(eq(clonedVoices.id, agent.voiceId), eq(clonedVoices.userId, req.user!.id)))
                .limit(1);
              if (cloned) {
                prebuiltVoice =
                  (cloned.baseVoice as 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr') || 'Charon';
                stylePrompt = cloned.stylePrompt;
                useVoiceDesignModel = true;
              }
            }

            ttsAudio = await synthesizeSpeechWithGemini({
              text: turnResult.replyText,
              voiceName: prebuiltVoice,
              stylePrompt,
              replySpeed: agent.replySpeed,
              replyPitch: agent.replyPitch,
              useVoiceDesignModel,
              userId: req.user!.id,
              agentId: agent.id,
            });
            ttsMs = Date.now() - ttsStart;
          } catch (ttsErr) {
            await writeSystemLog({
              userId: req.user!.id,
              agentId: agent.id,
              level: 'WARN',
              category: 'TTS',
              message: `TTS skipped: ${ttsErr instanceof Error ? ttsErr.message : 'err'}`,
            });
          }
        }

        res.json({
          transcript: userText,
          userMessage: savedUserMsg,
          assistantMessage: savedAssistantMsg,
          iotCommands: turnResult.iotCommands,
          ttsAudio,
          sttMs,
          ttsMs,
          trace: turnResult.trace,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Agent turn failed.' });
      }
    }
  );

  // =========================================================================
  // Knowledge Base (Beta) CRUD, Parsing, Embeddings & Recall Test
  // =========================================================================
  app.get('/api/kb', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const list = await db
        .select()
        .from(knowledgeBases)
        .where(eq(knowledgeBases.userId, req.user!.id))
        .orderBy(desc(knowledgeBases.createdAt));

      const enriched = await Promise.all(
        list.map(async (kb) => {
          const docs = await db
            .select({ id: kbDocuments.id })
            .from(kbDocuments)
            .where(eq(kbDocuments.knowledgeBaseId, kb.id));
          return { ...kb, documentCount: docs.length };
        })
      );

      res.json({ knowledgeBases: enriched });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load knowledge bases.' });
    }
  });

  app.post('/api/kb', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const enabled = req.body?.enabled !== false;
      if (!name) {
        res.status(400).json({ error: 'Knowledge base name is required.' });
        return;
      }

      const [created] = await db
        .insert(knowledgeBases)
        .values({ userId: req.user!.id, name, description, enabled })
        .returning();

      res.status(201).json({ knowledgeBase: { ...created, documentCount: 0 } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create knowledge base.' });
    }
  });

  app.patch('/api/kb/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [updated] = await db
        .update(knowledgeBases)
        .set({
          ...(req.body?.name !== undefined ? { name: String(req.body.name).trim() } : {}),
          ...(req.body?.description !== undefined ? { description: String(req.body.description) } : {}),
          ...(req.body?.enabled !== undefined ? { enabled: Boolean(req.body.enabled) } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }
      res.json({ knowledgeBase: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update knowledge base.' });
    }
  });

  app.delete('/api/kb/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select({ id: knowledgeBases.id })
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (kb) {
        await deletePrefixFromRustFs(`kb/${req.user!.id}/${kb.id}/`);
        await db
          .delete(knowledgeBases)
          .where(and(eq(knowledgeBases.id, kb.id), eq(knowledgeBases.userId, req.user!.id)));
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete knowledge base.' });
    }
  });

  app.get('/api/kb/:id/documents', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }
      const docs = await db
        .select()
        .from(kbDocuments)
        .where(eq(kbDocuments.knowledgeBaseId, kb.id))
        .orderBy(desc(kbDocuments.createdAt));

      res.json({ documents: docs });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list documents.' });
    }
  });

  // Presigned single/multipart chunked upload to RustFS (zero Multer server buffering)
  app.post('/api/kb/:id/uploads/presign', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isStorageConfigured()) {
        res.status(503).json({
          error:
            'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
        });
        return;
      }

      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }

      const filename = String(req.body?.filename || '').trim();
      const fileSize = Number(req.body?.fileSize || 0);
      const mimeType = String(req.body?.mimeType || 'application/octet-stream').trim() || 'application/octet-stream';

      if (!filename || !Number.isFinite(fileSize) || fileSize <= 0) {
        res.status(400).json({ error: 'Valid filename and non-empty fileSize are required.' });
        return;
      }
      if (fileSize > MAX_KB_PRESIGNED_BYTES) {
        res.status(413).json({
          error: `File too large (${(fileSize / (1024 * 1024)).toFixed(1)} MB). Maximum upload size is ${Math.round(MAX_KB_PRESIGNED_BYTES / (1024 * 1024))} MB.`,
        });
        return;
      }

      const docId = crypto.randomUUID();
      const safeName = sanitizeObjectSegment(filename);
      const storageKey = `kb/${req.user!.id}/${kb.id}/${docId}/${safeName}`;

      if (fileSize <= MULTIPART_CHUNK_SIZE_BYTES) {
        const presignedUrl = await createPresignedPutUrl({
          key: storageKey,
          contentType: mimeType,
          expiresInSeconds: 900,
        });
        res.json({
          docId,
          storageKey,
          mode: 'single',
          partSize: fileSize,
          totalParts: 1,
          presignedUrl,
        });
        return;
      }

      const uploadId = await initiateMultipartUpload({
        key: storageKey,
        contentType: mimeType,
      });
      const totalParts = Math.ceil(fileSize / MULTIPART_CHUNK_SIZE_BYTES);
      const parts = await createPresignedPartUrls({
        key: storageKey,
        uploadId,
        totalParts,
        expiresInSeconds: 900,
      });

      res.json({
        docId,
        storageKey,
        mode: 'multipart',
        uploadId,
        partSize: MULTIPART_CHUNK_SIZE_BYTES,
        totalParts,
        parts,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate presigned RustFS URL.' });
    }
  });

  // Strict SSRF-safe single-chunk fallback ONLY for browsers on HTTPS blocked from HTTP RustFS endpoint
  app.put(
    '/api/storage/relay-presigned',
    requireUserAuth,
    express.raw({ type: '*/*', limit: '8mb' }),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!isStorageConfigured()) {
          res.status(503).json({ error: 'RustFS storage is not configured.' });
          return;
        }
        const rawUrl = String(req.headers['x-presigned-url'] || '').trim();
        if (!rawUrl) {
          res.status(400).json({ error: 'Missing x-presigned-url header.' });
          return;
        }

        let targetUrl: URL;
        let rustOrigin: string;
        try {
          targetUrl = new URL(rawUrl);
          rustOrigin = new URL(getRustFsEndpoint()).origin;
        } catch {
          res.status(400).json({ error: 'Invalid presigned URL format.' });
          return;
        }

        const bucket = getBucketName();
        const userKbPrefix = `/${bucket}/kb/${req.user!.id}/`;
        const userVoicePrefix = `/${bucket}/voices/${req.user!.id}/`;
        const hasSignature =
          targetUrl.searchParams.has('X-Amz-Signature') || targetUrl.searchParams.has('Signature');

        if (
          targetUrl.origin !== rustOrigin ||
          targetUrl.pathname.includes('..') ||
          (!targetUrl.pathname.startsWith(userKbPrefix) && !targetUrl.pathname.startsWith(userVoicePrefix)) ||
          !hasSignature
        ) {
          res.status(403).json({ error: 'Unauthorized or invalid presigned storage target.' });
          return;
        }

        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (bodyBuf.length === 0) {
          res.status(400).json({ error: 'Empty chunk payload.' });
          return;
        }

        const upstreamHeaders: Record<string, string> = {};
        const chunkMime = req.headers['x-chunk-content-type'];
        if (typeof chunkMime === 'string' && chunkMime.trim()) {
          upstreamHeaders['Content-Type'] = chunkMime.trim();
        }

        const upstreamRes = await fetch(targetUrl.toString(), {
          method: 'PUT',
          headers: upstreamHeaders,
          body: new Uint8Array(bodyBuf),
        });

        if (!upstreamRes.ok) {
          const text = await upstreamRes.text().catch(() => '');
          res.status(upstreamRes.status).json({
            error: `RustFS presigned PUT failed (${upstreamRes.status}): ${text.slice(0, 180)}`,
          });
          return;
        }

        res.json({
          ok: true,
          etag: upstreamRes.headers.get('etag') || undefined,
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Chunk relay to RustFS failed.' });
      }
    }
  );

  app.post('/api/kb/:id/uploads/complete', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }

      const b = req.body || {};
      const docId = String(b.docId || crypto.randomUUID()).trim();
      const storageKey = String(b.storageKey || '').trim();
      const docName = String(b.name || 'untitled.txt').trim();
      const mimeType = String(b.mimeType || 'text/plain').trim() || 'text/plain';
      const mode = b.mode === 'multipart' ? 'multipart' : 'single';
      const uploadId = b.uploadId ? String(b.uploadId) : '';
      const parts: Array<{ partNumber: number; etag: string }> = Array.isArray(b.parts)
        ? b.parts.map((p: { partNumber?: unknown; etag?: unknown }) => ({
            partNumber: Number(p.partNumber),
            etag: String(p.etag || ''),
          }))
        : [];
      const chunkSize = Number(b.chunkSize || 800);
      const chunkOverlap = Number(b.chunkOverlap ?? 120);

      const expectedPrefix = `kb/${req.user!.id}/${kb.id}/`;
      if (!storageKey.startsWith(expectedPrefix) || storageKey.includes('..')) {
        res.status(403).json({ error: 'Invalid or unauthorized RustFS storage key.' });
        return;
      }

      if (mode === 'multipart') {
        if (!uploadId || parts.length === 0 || parts.some((p) => !p.partNumber || !p.etag)) {
          res.status(400).json({ error: 'Multipart upload completion requires uploadId and valid part ETags.' });
          return;
        }
        await completeMultipartUpload({
          key: storageKey,
          uploadId,
          parts,
        });
      }

      const head = await headObjectInRustFs(storageKey);
      const obj = await getObjectFromRustFs(storageKey);
      const extractedText = await extractDocumentText(obj.buffer, docName, mimeType);

      if (!extractedText.trim()) {
        await deleteObjectFromRustFs(storageKey);
        res.status(400).json({
          error: 'No readable text content found in the uploaded file.',
        });
        return;
      }

      const textChunks = chunkText(extractedText, chunkSize, chunkOverlap);

      const [doc] = await db
        .insert(kbDocuments)
        .values({
          id: docId,
          knowledgeBaseId: kb.id,
          name: docName,
          fileSize: head.contentLength || Number(b.fileSize || obj.buffer.length),
          mimeType,
          storageKey,
          parsingStatus: 'Parsed',
          chunkCount: textChunks.length,
        })
        .returning();

      await persistDocumentChunks({
        db,
        documentId: doc.id,
        knowledgeBaseId: kb.id,
        textChunks,
      });

      await writeSystemLog({
        userId: req.user!.id,
        category: 'KB',
        message: `Presigned ${mode} upload (${mode === 'multipart' ? parts.length : 1} chunk(s)) stored in RustFS (${storageKey}) & indexed ${textChunks.length} text chunks in KB "${kb.name}"`,
      });

      res.status(201).json({ document: doc });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to finalize document upload.' });
    }
  });

  app.post('/api/kb/:id/uploads/abort', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const storageKey = String(req.body?.storageKey || '').trim();
      const uploadId = req.body?.uploadId ? String(req.body.uploadId) : '';
      const expectedPrefix = `kb/${req.user!.id}/${req.params.id}/`;
      if (!storageKey.startsWith(expectedPrefix) || storageKey.includes('..')) {
        res.status(403).json({ error: 'Invalid or unauthorized RustFS storage key.' });
        return;
      }
      if (uploadId) {
        await abortMultipartUpload({ key: storageKey, uploadId });
      }
      await deleteObjectFromRustFs(storageKey);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to abort upload.' });
    }
  });

  app.post(
    '/api/kb/:id/documents',
    requireUserAuth,
    handleKbFileUpload,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = getDb();
        const [kb] = await db
          .select()
          .from(knowledgeBases)
          .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
          .limit(1);
        if (!kb) {
          res.status(404).json({ error: 'Knowledge base not found.' });
          return;
        }

        const file = req.file;
        const rawTextFromBody = req.body?.textContent ? String(req.body.textContent) : '';
        const docName = String(req.body?.name || file?.originalname || 'untitled.txt').trim();

        let extractedText = rawTextFromBody;
        const mimeType = file?.mimetype || 'text/plain';
        const fileSize = file?.size || Buffer.byteLength(rawTextFromBody);

        if (file) {
          extractedText = await extractDocumentText(file.buffer, file.originalname, mimeType);
        }

        if (!extractedText.trim()) {
          res.status(400).json({
            error: 'No readable text content found in the uploaded file.',
          });
          return;
        }

        if (!isStorageConfigured()) {
          res.status(503).json({
            error:
              'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
          });
          return;
        }

        const chunkSize = Number(req.body?.chunkSize || 800);
        const chunkOverlap = Number(req.body?.chunkOverlap ?? 120);
        const textChunks = chunkText(extractedText, chunkSize, chunkOverlap);
        const docId = crypto.randomUUID();
        const safeName = sanitizeObjectSegment(docName);
        const storageKey = `kb/${req.user!.id}/${kb.id}/${docId}/${safeName}`;
        const rawBuffer = file ? file.buffer : Buffer.from(extractedText, 'utf8');

        await putObjectToRustFs({
          key: storageKey,
          body: rawBuffer,
          contentType: mimeType,
        });

        const [doc] = await db
          .insert(kbDocuments)
          .values({
            id: docId,
            knowledgeBaseId: kb.id,
            name: docName,
            fileSize,
            mimeType,
            storageKey,
            parsingStatus: 'Parsed',
            chunkCount: textChunks.length,
          })
          .returning();

        await persistDocumentChunks({
          db,
          documentId: doc.id,
          knowledgeBaseId: kb.id,
          textChunks,
        });

        await writeSystemLog({
          userId: req.user!.id,
          category: 'KB',
          message: `Stored "${docName}" in RustFS (${storageKey}) and parsed ${textChunks.length} chunks in KB "${kb.name}"`,
        });

        res.status(201).json({ document: doc });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Document parsing failed.' });
      }
    }
  );

  app.get('/api/kb/:id/documents/:docId/download', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }

      const [doc] = await db
        .select()
        .from(kbDocuments)
        .where(and(eq(kbDocuments.id, req.params.docId), eq(kbDocuments.knowledgeBaseId, kb.id)))
        .limit(1);
      if (!doc || !doc.storageKey) {
        res.status(404).json({ error: 'Document file not found in RustFS storage.' });
        return;
      }

      const obj = await getObjectFromRustFs(doc.storageKey);
      res.setHeader('Content-Type', doc.mimeType || obj.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeObjectSegment(doc.name)}"`
      );
      res.send(obj.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to download document.' });
    }
  });

  app.get('/api/kb/:id/documents/:docId/chunks', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }

      const chunks = await db
        .select({
          id: kbChunks.id,
          chunkIndex: kbChunks.chunkIndex,
          content: kbChunks.content,
          tokenCount: kbChunks.tokenCount,
        })
        .from(kbChunks)
        .where(and(eq(kbChunks.documentId, req.params.docId), eq(kbChunks.knowledgeBaseId, kb.id)))
        .orderBy(kbChunks.chunkIndex);

      res.json({ chunks });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load chunks.' });
    }
  });

  app.delete('/api/kb/:id/documents/:docId', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }
      const [doc] = await db
        .select()
        .from(kbDocuments)
        .where(and(eq(kbDocuments.id, req.params.docId), eq(kbDocuments.knowledgeBaseId, kb.id)))
        .limit(1);
      if (doc?.storageKey) {
        await deleteObjectFromRustFs(doc.storageKey);
      }
      await db
        .delete(kbDocuments)
        .where(and(eq(kbDocuments.id, req.params.docId), eq(kbDocuments.knowledgeBaseId, kb.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete document.' });
    }
  });

  app.post('/api/kb/:id/recall', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [kb] = await db
        .select()
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, req.params.id), eq(knowledgeBases.userId, req.user!.id)))
        .limit(1);
      if (!kb) {
        res.status(404).json({ error: 'Knowledge base not found.' });
        return;
      }

      const query = String(req.body?.query || '').trim();
      if (!query) {
        res.status(400).json({ error: 'Recall query is required.' });
        return;
      }

      const matches = await retrieveKnowledgeChunks(kb.id, query, 5);
      res.json({ matches });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Recall test failed.' });
    }
  });

  // =========================================================================
  // Devices & Separated Device JWT Provisioning
  // =========================================================================
  app.get('/api/devices', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(devices)
        .where(eq(devices.userId, req.user!.id))
        .orderBy(desc(devices.createdAt));

      res.json({
        devices: rows.map(({ deviceTokenHash: _h, ...rest }) => rest),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load devices.' });
    }
  });

  app.post('/api/devices', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || 'esp32-s3-breadboard').trim();
      const boardType = String(req.body?.boardType || 'esp32s3-breadboard').trim();
      const macAddress = String(req.body?.macAddress || '').trim().toLowerCase();
      const agentId = req.body?.agentId ? String(req.body.agentId) : null;
      const displayLayoutId = req.body?.displayLayoutId ? String(req.body.displayLayoutId) : null;
      const hardwareConfig: HardwareConfig = req.body?.hardwareConfig || DEFAULT_ESP32S3_HARDWARE;

      if (!macAddress || !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(macAddress)) {
        res.status(400).json({
          error: 'Valid MAC address required (format aa:bb:cc:dd:ee:ff).',
        });
        return;
      }

      if (agentId) {
        const [agent] = await db
          .select({ id: agents.id })
          .from(agents)
          .where(and(eq(agents.id, agentId), eq(agents.userId, req.user!.id)))
          .limit(1);
        if (!agent) {
          res.status(404).json({ error: 'Selected agent not found.' });
          return;
        }
      }

      if (displayLayoutId) {
        const [layout] = await db
          .select({ id: displayLayouts.id })
          .from(displayLayouts)
          .where(and(eq(displayLayouts.id, displayLayoutId), eq(displayLayouts.userId, req.user!.id)))
          .limit(1);
        if (!layout) {
          res.status(404).json({ error: 'Selected display layout not found.' });
          return;
        }
      }

      const deviceId = crypto.randomUUID();
      const { token: deviceJwt, jti, tokenHash } = issueDeviceJwt({
        deviceId,
        userId: req.user!.id,
        macAddress,
      });

      const [created] = await db
        .insert(devices)
        .values({
          id: deviceId,
          userId: req.user!.id,
          agentId,
          displayLayoutId,
          name,
          boardType,
          chipModel: 'ESP32-S3',
          macAddress,
          firmwareVersion: '2.6.0',
          accessAgreement: 'JWT Secured',
          otaEnabled: true,
          deviceTokenJti: jti,
          deviceTokenHash: tokenHash,
          hardwareConfig,
          iotState: {},
          status: 'offline',
        })
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        deviceId: created.id,
        agentId,
        category: 'DEVICE_JWT',
        message: `Registered ESP32-S3 device "${name}" (${macAddress}) and issued Device JWT`,
      });

      const { deviceTokenHash: _h, ...safeDevice } = created;
      res.status(201).json({ device: safeDevice, deviceJwt });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register device.' });
    }
  });

  app.patch('/api/devices/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const b = req.body || {};

      if (b.displayLayoutId) {
        const [layout] = await db
          .select({ id: displayLayouts.id })
          .from(displayLayouts)
          .where(and(eq(displayLayouts.id, String(b.displayLayoutId)), eq(displayLayouts.userId, req.user!.id)))
          .limit(1);
        if (!layout) {
          res.status(404).json({ error: 'Selected display layout not found.' });
          return;
        }
      }

      const [updated] = await db
        .update(devices)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          ...(b.agentId !== undefined ? { agentId: b.agentId || null } : {}),
          ...(b.displayLayoutId !== undefined ? { displayLayoutId: b.displayLayoutId || null } : {}),
          ...(b.otaEnabled !== undefined ? { otaEnabled: Boolean(b.otaEnabled) } : {}),
          ...(b.hardwareConfig !== undefined ? { hardwareConfig: b.hardwareConfig } : {}),
        })
        .where(and(eq(devices.id, req.params.id), eq(devices.userId, req.user!.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Device not found.' });
        return;
      }

      const { deviceTokenHash: _h, ...safeDevice } = updated;
      res.json({ device: safeDevice });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update device.' });
    }
  });

  app.post('/api/devices/:id/rotate-jwt', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(devices)
        .where(and(eq(devices.id, req.params.id), eq(devices.userId, req.user!.id)))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Device not found.' });
        return;
      }

      const { token: deviceJwt, jti, tokenHash } = issueDeviceJwt({
        deviceId: existing.id,
        userId: req.user!.id,
        macAddress: existing.macAddress,
      });

      await db
        .update(devices)
        .set({ deviceTokenJti: jti, deviceTokenHash: tokenHash })
        .where(eq(devices.id, existing.id));

      await writeSystemLog({
        userId: req.user!.id,
        deviceId: existing.id,
        category: 'DEVICE_JWT',
        message: `Rotated Device JWT for "${existing.name}" (${existing.macAddress})`,
      });

      res.json({ deviceJwt, jti });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to rotate device JWT.' });
    }
  });

  app.post('/api/devices/:id/iot', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [existing] = await db
        .select()
        .from(devices)
        .where(and(eq(devices.id, req.params.id), eq(devices.userId, req.user!.id)))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Device not found.' });
        return;
      }

      const pinName = String(req.body?.pinName || 'relay_1');
      const gpio = Number(req.body?.gpio ?? 14);
      const value = Number(req.body?.value ?? 0);
      const action = value > 0 ? 'on' : 'off';

      const nextState = {
        ...(existing.iotState || {}),
        [pinName]: { gpio, action, value, updatedAt: new Date().toISOString() },
      };

      const [updated] = await db
        .update(devices)
        .set({ iotState: nextState })
        .where(eq(devices.id, existing.id))
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        deviceId: existing.id,
        category: 'IOT',
        message: `Console IoT override: ${pinName} (GPIO ${gpio}) -> ${action}`,
      });

      const { deviceTokenHash: _h, ...safeDevice } = updated;
      res.json({ device: safeDevice });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update IoT GPIO.' });
    }
  });

  app.delete('/api/devices/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      await db
        .delete(devices)
        .where(and(eq(devices.id, req.params.id), eq(devices.userId, req.user!.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete device.' });
    }
  });

  // =========================================================================
  // Display UI Designer Layouts & RustFS Compiled Image Assets
  // =========================================================================
  app.post('/api/display-assets', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      if (!isStorageConfigured()) {
        res.status(503).json({
          error:
            'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
        });
        return;
      }

      const width = Math.min(Math.max(Number(req.body?.width || 0), 1), 128);
      const height = Math.min(Math.max(Number(req.body?.height || 0), 1), 128);
      const isColor = Boolean(req.body?.isColor);
      const previewPngBase64 = String(req.body?.previewPngBase64 || '');
      const rgb565Words = Array.isArray(req.body?.rgb565Words)
        ? req.body.rgb565Words.map((n: unknown) => Number(n) & 0xffff)
        : undefined;
      const monoBytes = Array.isArray(req.body?.monoBytes)
        ? req.body.monoBytes.map((n: unknown) => Number(n) & 0xff)
        : undefined;

      if (!previewPngBase64 || (!rgb565Words?.length && !monoBytes?.length)) {
        res.status(400).json({ error: 'Compiled bitmap payload and PNG preview are required.' });
        return;
      }

      const assetId = crypto.randomUUID();
      const assetKey = `display-assets/${req.user!.id}/${assetId}.json`;
      const payload = {
        assetKey,
        width,
        height,
        isColor,
        previewPngBase64,
        rgb565Words,
        monoBytes,
      };

      await putObjectToRustFs({
        key: assetKey,
        body: JSON.stringify(payload),
        contentType: 'application/json',
      });

      await writeSystemLog({
        userId: req.user!.id,
        category: 'SYSTEM',
        message: `Stored display bitmap asset ${width}x${height} (${isColor ? 'RGB565' : '1-bit'}) in RustFS (${assetKey})`,
      });

      res.status(201).json({ asset: payload });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store display asset.' });
    }
  });

  app.get('/api/display-assets/load', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const assetKey = String(req.query.key || '').trim();
      const allowedPrefix = `display-assets/${req.user!.id}/`;
      if (!assetKey || !assetKey.startsWith(allowedPrefix) || assetKey.includes('..')) {
        res.status(403).json({ error: 'Invalid or unauthorized display asset key.' });
        return;
      }
      const obj = await getObjectFromRustFs(assetKey);
      const parsed = JSON.parse(obj.buffer.toString('utf8'));
      res.json({ asset: parsed });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Display asset not found in RustFS.' });
    }
  });

  app.get('/api/display-layouts', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(displayLayouts)
        .where(eq(displayLayouts.userId, req.user!.id))
        .orderBy(desc(displayLayouts.updatedAt));
      res.json({ layouts: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load display layouts.' });
    }
  });

  app.post('/api/display-layouts', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = String(req.body?.name || 'Custom Screen UI').trim();
      const displayModel = String(req.body?.displayModel || 'ST7735_128x128');
      const width = 128;
      const height =
        displayModel === 'ST7735_128x128'
          ? 128
          : displayModel === 'SSD1306_128x32'
            ? 32
            : 64;
      const spec = req.body?.spec as DisplayLayoutSpec | undefined;

      if (!spec || !spec.background || !Array.isArray(spec.elements)) {
        res.status(400).json({ error: 'Valid display layout spec is required.' });
        return;
      }

      const [created] = await db
        .insert(displayLayouts)
        .values({
          userId: req.user!.id,
          name,
          displayModel,
          width,
          height,
          spec,
        })
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        category: 'SYSTEM',
        message: `Created Display UI Layout "${name}" (${displayModel})`,
      });

      res.status(201).json({ layout: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create display layout.' });
    }
  });

  app.patch('/api/display-layouts/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const b = req.body || {};
      const displayModel = b.displayModel ? String(b.displayModel) : undefined;
      const height =
        displayModel === 'ST7735_128x128'
          ? 128
          : displayModel === 'SSD1306_128x32'
            ? 32
            : displayModel
              ? 64
              : undefined;

      const [updated] = await db
        .update(displayLayouts)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          ...(displayModel ? { displayModel, width: 128, height } : {}),
          ...(b.spec !== undefined ? { spec: b.spec as DisplayLayoutSpec } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(displayLayouts.id, req.params.id), eq(displayLayouts.userId, req.user!.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Display layout not found.' });
        return;
      }
      res.json({ layout: updated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update display layout.' });
    }
  });

  app.delete('/api/display-layouts/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      await db
        .delete(displayLayouts)
        .where(and(eq(displayLayouts.id, req.params.id), eq(displayLayouts.userId, req.user!.id)));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete display layout.' });
    }
  });

  // =========================================================================
  // Firmware Builder (ESP32-S3 Arduino + ESP32-HTTP-Client + JWT)
  // =========================================================================
  app.get('/api/firmware/builds', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const rows = await db
        .select()
        .from(firmwareBuilds)
        .where(eq(firmwareBuilds.userId, req.user!.id))
        .orderBy(desc(firmwareBuilds.createdAt));

      res.json({ builds: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load builds.' });
    }
  });

  app.post('/api/firmware/builds', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    const start = Date.now();
    try {
      const db = getDb();
      const b = req.body || {};

      const boardType = String(b.boardType || 'ESP32-S3-DevKitC-1 N16R8');
      const boardId = String(b.boardId || 'esp32-s3-devkitc-1');
      const displayModel = (b.displayModel || 'ST7735_128x128') as HardwareConfig['display']['model'];
      const firmwareLanguage = String(b.firmwareLanguage || 'Indonesian');
      const wakeWord = String(b.wakeWord || 'No wake word');
      const requestedDisplayLayoutId = b.displayLayoutId ? String(b.displayLayoutId) : null;
      const hardwareConfig: HardwareConfig = b.hardwareConfig || {
        ...DEFAULT_ESP32S3_HARDWARE,
        display: {
          ...DEFAULT_ESP32S3_HARDWARE.display,
          model: displayModel,
        },
      };

      const validation = validateHardwarePinout(hardwareConfig);
      if (!validation.valid) {
        res.status(400).json({
          error: `GPIO pin conflict detected: ${validation.errors.join(' ')}`,
          errors: validation.errors,
        });
        return;
      }

      let deviceId: string | null = b.deviceId ? String(b.deviceId) : null;
      let deviceJwt = '';
      let deviceName = boardId;
      let macAddress = '00:00:00:00:00:00';
      let boundDeviceLayoutId: string | null = null;

      if (deviceId) {
        const [dev] = await db
          .select()
          .from(devices)
          .where(and(eq(devices.id, deviceId), eq(devices.userId, req.user!.id)))
          .limit(1);
        if (!dev) {
          res.status(404).json({ error: 'Selected target device not found.' });
          return;
        }
        boundDeviceLayoutId = dev.displayLayoutId || null;
        const rotated = issueDeviceJwt({
          deviceId: dev.id,
          userId: req.user!.id,
          macAddress: dev.macAddress,
        });
        await db
          .update(devices)
          .set({
            deviceTokenJti: rotated.jti,
            deviceTokenHash: rotated.tokenHash,
            hardwareConfig,
            ...(requestedDisplayLayoutId ? { displayLayoutId: requestedDisplayLayoutId } : {}),
          })
          .where(eq(devices.id, dev.id));
        deviceJwt = rotated.token;
        deviceName = dev.name;
        macAddress = dev.macAddress;
      } else {
        // Auto-provision a dedicated ESP32-S3 device identity for this firmware build
        const newId = crypto.randomUUID();
        const bytes = crypto.randomBytes(6);
        bytes[0] = (bytes[0] | 0x02) & 0xfe;
        macAddress = Array.from(bytes)
          .map((x) => x.toString(16).padStart(2, '0'))
          .join(':');
        const issued = issueDeviceJwt({
          deviceId: newId,
          userId: req.user!.id,
          macAddress,
        });
        const [createdDev] = await db
          .insert(devices)
          .values({
            id: newId,
            userId: req.user!.id,
            displayLayoutId: requestedDisplayLayoutId,
            name: `${boardId}-${macAddress.slice(-5).replace(':', '')}`,
            boardType,
            chipModel: 'ESP32-S3',
            macAddress,
            firmwareVersion: '2.6.0',
            accessAgreement: 'JWT Secured',
            otaEnabled: true,
            deviceTokenJti: issued.jti,
            deviceTokenHash: issued.tokenHash,
            hardwareConfig,
          })
          .returning();
        deviceId = createdDev.id;
        deviceName = createdDev.name;
        deviceJwt = issued.token;
      }

      const effectiveLayoutId = requestedDisplayLayoutId || boundDeviceLayoutId;
      let resolvedDisplayLayout: {
        id: string;
        name: string;
        spec: DisplayLayoutSpec;
        assets: Record<string, CompiledAssetForFirmware>;
      } | null = null;

      if (effectiveLayoutId && displayModel !== 'NONE') {
        const [layoutRow] = await db
          .select()
          .from(displayLayouts)
          .where(and(eq(displayLayouts.id, effectiveLayoutId), eq(displayLayouts.userId, req.user!.id)))
          .limit(1);

        if (layoutRow) {
          const assetKeys = new Set<string>();
          if (layoutRow.spec.background?.mode === 'image' && layoutRow.spec.background.assetKey) {
            assetKeys.add(layoutRow.spec.background.assetKey);
          }
          for (const el of layoutRow.spec.elements || []) {
            if (el.visible && el.type === 'image' && el.assetKey) {
              assetKeys.add(el.assetKey);
            }
          }

          const assets: Record<string, CompiledAssetForFirmware> = {};
          const allowedPrefix = `display-assets/${req.user!.id}/`;
          await Promise.all(
            Array.from(assetKeys).map(async (key) => {
              if (!key.startsWith(allowedPrefix) || key.includes('..')) return;
              try {
                const obj = await getObjectFromRustFs(key);
                const parsed = JSON.parse(obj.buffer.toString('utf8')) as CompiledAssetForFirmware;
                assets[key] = parsed;
              } catch {
                // Skip missing asset cleanly
              }
            })
          );

          resolvedDisplayLayout = {
            id: layoutRow.id,
            name: layoutRow.name,
            spec: layoutRow.spec,
            assets,
          };
        }
      }

      const bundle = generateEsp32S3ArduinoFirmware({
        boardType,
        boardId,
        displayModel,
        firmwareLanguage,
        wakeWord,
        wifiSsid: b.wifiSsid,
        wifiPassword: b.wifiPassword,
        backendBaseUrl: getBackendOrigin(req),
        deviceJwt,
        deviceName,
        macAddress,
        hardwareConfig,
        displayLayout: resolvedDisplayLayout,
      });

      if (!isStorageConfigured()) {
        res.status(503).json({
          error:
            'RustFS storage is not configured. Set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.',
        });
        return;
      }

      const buildId = crypto.randomUUID();
      const prefix = `firmware/${req.user!.id}/${buildId}`;
      const safeBoardId = sanitizeObjectSegment(boardId);
      const sourceStorageKey = `${prefix}/main.cpp`;
      const configStorageKey = `${prefix}/config.h`;
      const uiHeaderStorageKey = `${prefix}/ui_layout.h`;
      const logStorageKey = `${prefix}/build.log`;
      const zipStorageKey = `${prefix}/bundle.zip`;

      const packaged = await createFirmwareZipBuffer({
        boardId,
        sourceCode: bundle.sourceCode,
        configHeader: bundle.configHeader,
        uiHeader: bundle.uiHeader,
        hasCustomDisplayLayout: Boolean(resolvedDisplayLayout),
        buildLog: bundle.buildLog,
      });

      const buildDurationMs = Date.now() - start;

      await Promise.all([
        putObjectToRustFs({
          key: sourceStorageKey,
          body: packaged.mainCpp,
          contentType: 'text/plain; charset=utf-8',
        }),
        putObjectToRustFs({
          key: configStorageKey,
          body: bundle.configHeader,
          contentType: 'text/plain; charset=utf-8',
        }),
        putObjectToRustFs({
          key: uiHeaderStorageKey,
          body: packaged.uiHeaderUsed,
          contentType: 'text/plain; charset=utf-8',
        }),
        putObjectToRustFs({
          key: logStorageKey,
          body: packaged.githubNote,
          contentType: 'text/plain; charset=utf-8',
        }),
        putObjectToRustFs({
          key: zipStorageKey,
          body: packaged.zipBuffer,
          contentType: 'application/zip',
        }),
      ]);

      const [savedBuild] = await db
        .insert(firmwareBuilds)
        .values({
          id: buildId,
          userId: req.user!.id,
          deviceId,
          displayLayoutId: resolvedDisplayLayout?.id || null,
          chipModel: 'ESP32-S3',
          boardType,
          boardId,
          displayModel,
          firmwareLanguage,
          wakeWord,
          firmwareVersion: bundle.firmwareVersion,
          commitHash: bundle.commitHash,
          status: bundle.pinValidationPassed ? 'Completed' : 'Failed',
          buildDurationMs,
          hardwareConfig,
          sourceStorageKey,
          configStorageKey,
          uiHeaderStorageKey,
          zipStorageKey,
          logStorageKey,
        })
        .returning();

      await writeSystemLog({
        userId: req.user!.id,
        deviceId,
        category: 'FIRMWARE',
        message: `Built ESP32-S3 firmware (${boardId}, ${displayModel}, UI="${resolvedDisplayLayout?.name || 'Default'}", GitHub=${packaged.hydratedFromGithub}) and uploaded artifacts to RustFS in ${buildDurationMs}ms`,
      });

      res.status(201).json({
        build: {
          ...savedBuild,
          sourceCode: packaged.mainCpp,
          configHeader: bundle.configHeader,
          uiHeader: packaged.uiHeaderUsed,
          buildLog: packaged.githubNote,
        },
        deviceJwt,
        warnings: bundle.warnings,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Firmware build failed.' });
    }
  });

  app.get('/api/firmware/builds/:id/artifacts', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [build] = await db
        .select()
        .from(firmwareBuilds)
        .where(and(eq(firmwareBuilds.id, req.params.id), eq(firmwareBuilds.userId, req.user!.id)))
        .limit(1);
      if (!build) {
        res.status(404).json({ error: 'Firmware build not found.' });
        return;
      }

      const [inoObj, cfgObj, uiObj, logObj] = await Promise.all([
        build.sourceStorageKey
          ? getObjectFromRustFs(build.sourceStorageKey)
          : Promise.resolve({ buffer: Buffer.from('// Not stored'), contentType: 'text/plain' }),
        build.configStorageKey
          ? getObjectFromRustFs(build.configStorageKey)
          : Promise.resolve({ buffer: Buffer.from('// Not stored'), contentType: 'text/plain' }),
        build.uiHeaderStorageKey
          ? getObjectFromRustFs(build.uiHeaderStorageKey)
          : Promise.resolve({ buffer: Buffer.from('// Default UI header (not stored separately)'), contentType: 'text/plain' }),
        build.logStorageKey
          ? getObjectFromRustFs(build.logStorageKey)
          : Promise.resolve({ buffer: Buffer.from('// Not stored'), contentType: 'text/plain' }),
      ]);

      res.json({
        sourceCode: inoObj.buffer.toString('utf8'),
        configHeader: cfgObj.buffer.toString('utf8'),
        uiHeader: uiObj.buffer.toString('utf8'),
        buildLog: logObj.buffer.toString('utf8'),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load firmware artifacts.' });
    }
  });

  const ensureCompatibleConfigHeader = (rawCfg: string): string => {
    let out = rawCfg;
    if (!out.includes('DM_AUDIO_TEST_BUTTON_PIN')) {
      out += `\n#ifndef DM_AUDIO_TEST_BUTTON_PIN\n#define DM_AUDIO_TEST_BUTTON_PIN 2\n#endif\n#ifndef DM_AUDIO_TEST_SINE_TONE\n#define DM_AUDIO_TEST_SINE_TONE 0\n#endif\n`;
    }
    return out;
  };

  const ensureCompatibleUiHeader = (rawUi: string): string => {
    if (!rawUi || rawUi.includes('dmNormalizeDisplayStatus')) return rawUi;
    const helper = `\ninline String dmNormalizeDisplayStatus(const String& status) {\n  if (status == "LISTENING" || status == "TEST REC") return "LISTENING";\n  if (status == "THINKING") return "THINKING";\n  if (status == "SPEAKING") return "SPEAKING";\n  if (status == "WIFI") return "WIFI";\n  if (status == "ERROR" || status.indexOf("ERR") >= 0) return "ERROR";\n  return "READY";\n}\n`;
    return rawUi.replace('struct DisplayRuntimeState', `${helper}\nstruct DisplayRuntimeState`);
  };

  app.get('/api/firmware/builds/:id/download', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [build] = await db
        .select()
        .from(firmwareBuilds)
        .where(and(eq(firmwareBuilds.id, req.params.id), eq(firmwareBuilds.userId, req.user!.id)))
        .limit(1);
      if (!build) {
        res.status(404).json({ error: 'Firmware build not found.' });
        return;
      }

      const format = String(req.query.format || 'zip');
      const safeBoardId = sanitizeObjectSegment(build.boardId);

      if (format === 'ino') {
        if (!build.sourceStorageKey) {
          res.status(404).json({ error: 'Source file not found in RustFS.' });
          return;
        }
        const obj = await getObjectFromRustFs(build.sourceStorageKey);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="main.cpp"`
        );
        res.send(obj.buffer);
        return;
      }

      if (format === 'config') {
        if (!build.configStorageKey) {
          res.status(404).json({ error: 'Config header not found in RustFS.' });
          return;
        }
        const obj = await getObjectFromRustFs(build.configStorageKey);
        const compatibleConfig = ensureCompatibleConfigHeader(obj.buffer.toString('utf8'));
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="config.h"');
        res.send(Buffer.from(compatibleConfig, 'utf8'));
        return;
      }

      if (format === 'ui') {
        if (!build.uiHeaderStorageKey) {
          res.status(404).json({ error: 'UI layout header not found in RustFS.' });
          return;
        }
        const obj = await getObjectFromRustFs(build.uiHeaderStorageKey);
        const compatibleUi = ensureCompatibleUiHeader(obj.buffer.toString('utf8'));
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="ui_layout.h"');
        res.send(Buffer.from(compatibleUi, 'utf8'));
        return;
      }

      if (!build.zipStorageKey) {
        res.status(404).json({ error: 'ZIP bundle not found in RustFS.' });
        return;
      }
      const obj = await getObjectFromRustFs(build.zipStorageKey);
      let zipBufferToSend = obj.buffer;

      let needsGitHubUpgrade = false;
      try {
        const existingZip = await JSZip.loadAsync(obj.buffer);
        const entryNames = Object.keys(existingZip.files);
        const hasMainCpp = entryNames.some((n) => n.endsWith('/src/main.cpp') || n === 'src/main.cpp');
        const hasLegacyIno = entryNames.some((n) => n.endsWith('.ino'));
        if (!hasMainCpp || hasLegacyIno) {
          needsGitHubUpgrade = true;
        }
      } catch {
        needsGitHubUpgrade = true;
      }

      if (needsGitHubUpgrade) {
        const [cfgRes, uiRes, srcRes, logRes] = await Promise.all([
          build.configStorageKey ? getObjectFromRustFs(build.configStorageKey).catch(() => null) : Promise.resolve(null),
          build.uiHeaderStorageKey ? getObjectFromRustFs(build.uiHeaderStorageKey).catch(() => null) : Promise.resolve(null),
          build.sourceStorageKey ? getObjectFromRustFs(build.sourceStorageKey).catch(() => null) : Promise.resolve(null),
          build.logStorageKey ? getObjectFromRustFs(build.logStorageKey).catch(() => null) : Promise.resolve(null),
        ]);

        const configHeader = ensureCompatibleConfigHeader(
          cfgRes?.buffer.toString('utf8') || '// Missing config.h'
        );
        const uiHeader = ensureCompatibleUiHeader(
          uiRes?.buffer.toString('utf8') || '// Default UI'
        );
        const sourceCode = srcRes?.buffer.toString('utf8') || '';
        const buildLog = logRes?.buffer.toString('utf8') || `[UPGRADE] Build ${build.id} hydrated from GitHub`;

        const packaged = await createFirmwareZipBuffer({
          boardId: build.boardId,
          sourceCode,
          configHeader,
          uiHeader,
          hasCustomDisplayLayout: Boolean(build.displayLayoutId),
          buildLog,
        });

        zipBufferToSend = packaged.zipBuffer;

        if (packaged.hydratedFromGithub) {
          await Promise.all([
            putObjectToRustFs({
              key: build.zipStorageKey,
              body: packaged.zipBuffer,
              contentType: 'application/zip',
            }),
            build.configStorageKey
              ? putObjectToRustFs({
                  key: build.configStorageKey,
                  body: configHeader,
                  contentType: 'text/plain; charset=utf-8',
                })
              : Promise.resolve(),
            build.sourceStorageKey
              ? putObjectToRustFs({
                  key: build.sourceStorageKey,
                  body: packaged.mainCpp,
                  contentType: 'text/plain; charset=utf-8',
                })
              : Promise.resolve(),
            build.uiHeaderStorageKey
              ? putObjectToRustFs({
                  key: build.uiHeaderStorageKey,
                  body: packaged.uiHeaderUsed,
                  contentType: 'text/plain; charset=utf-8',
                })
              : Promise.resolve(),
            build.logStorageKey
              ? putObjectToRustFs({
                  key: build.logStorageKey,
                  body: packaged.githubNote,
                  contentType: 'text/plain; charset=utf-8',
                })
              : Promise.resolve(),
          ]).catch(() => {
            // Non-fatal if background cache upgrade fails
          });
        }
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="DialogMachineFirmware-${safeBoardId}-v${build.firmwareVersion}.zip"`
      );
      res.send(zipBufferToSend);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Download failed.' });
    }
  });

  app.delete('/api/firmware/builds/:id', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [build] = await db
        .select({ id: firmwareBuilds.id })
        .from(firmwareBuilds)
        .where(and(eq(firmwareBuilds.id, req.params.id), eq(firmwareBuilds.userId, req.user!.id)))
        .limit(1);
      if (build) {
        await deletePrefixFromRustFs(`firmware/${req.user!.id}/${build.id}/`);
        await db
          .delete(firmwareBuilds)
          .where(and(eq(firmwareBuilds.id, build.id), eq(firmwareBuilds.userId, req.user!.id)));
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete build.' });
    }
  });

  // =========================================================================
  // Separated ESP32-S3 Device Runtime Endpoints (ONLY Device JWT allowed)
  // =========================================================================
  app.post('/api/device/heartbeat', requireDeviceAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const device = req.device!;
      const fw = req.body?.firmwareVersion ? String(req.body.firmwareVersion) : device.firmwareVersion;

      await db
        .update(devices)
        .set({
          status: 'online',
          lastSeenAt: new Date(),
          firmwareVersion: fw,
        })
        .where(eq(devices.id, device.id));

      await writeSystemLog({
        userId: device.userId,
        deviceId: device.id,
        agentId: device.agentId,
        level: 'DEBUG',
        category: 'DEVICE_JWT',
        message: `Heartbeat from ${device.name} (${device.macAddress}) RSSI=${req.body?.rssi ?? 'n/a'}`,
      });

      res.json({
        ok: true,
        deviceId: device.id,
        otaAvailable: false,
        iotState: device.iotState,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Heartbeat failed.' });
    }
  });

  app.get('/api/device/config', requireDeviceAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const device = req.device!;
      let agentInfo = null;
      if (device.agentId) {
        const [a] = await db
          .select({
            id: agents.id,
            name: agents.name,
            language: agents.language,
            voiceId: agents.voiceId,
            llmModel: agents.llmModel,
          })
          .from(agents)
          .where(eq(agents.id, device.agentId))
          .limit(1);
        agentInfo = a || null;
      }

      res.json({
        device: {
          id: device.id,
          name: device.name,
          hardwareConfig: device.hardwareConfig,
          otaEnabled: device.otaEnabled,
        },
        agent: agentInfo,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Config fetch failed.' });
    }
  });

  app.post('/api/device/voice-turn', requireDeviceAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const device = req.device!;

      if (!device.agentId) {
        res.status(400).json({ error: 'Device is not linked to an AI Agent yet.' });
        return;
      }

      const [agent] = await db
        .select()
        .from(agents)
        .where(eq(agents.id, device.agentId))
        .limit(1);
      if (!agent) {
        res.status(404).json({ error: 'Linked agent not found.' });
        return;
      }

      let userText = String(req.body?.text || '').trim();
      const audioBase64 = req.body?.audioBase64 ? String(req.body.audioBase64) : null;
      const mimeType = String(req.body?.mimeType || 'audio/wav');

      if (!userText && audioBase64) {
        userText = await transcribeAudioWithGemini({
          audioBase64,
          mimeType,
          language: agent.language,
          userId: device.userId,
          agentId: agent.id,
          deviceId: device.id,
        });
      }

      if (!userText) {
        res.status(400).json({ error: 'No speech or text detected.' });
        return;
      }

      // Find or create device conversation session
      let [conv] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.agentId, agent.id), eq(conversations.deviceId, device.id)))
        .orderBy(desc(conversations.updatedAt))
        .limit(1);

      if (!conv) {
        const [newConv] = await db
          .insert(conversations)
          .values({
            agentId: agent.id,
            deviceId: device.id,
            title: `${device.name} · ${userText.slice(0, 32)}`,
            modelUsed: agent.llmModel,
          })
          .returning();
        conv = newConv;
      }

      const prior = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(messages.createdAt);

      await db.insert(messages).values({
        conversationId: conv.id,
        role: 'user',
        content: userText,
        audioTranscript: audioBase64 ? userText : null,
      });

      const turn = await runAgentTurn({
        agent,
        deviceId: device.id,
        history: prior
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
        userText,
      });

      await db.insert(messages).values({
        conversationId: conv.id,
        role: 'assistant',
        content: turn.replyText,
        toolCalls: turn.toolCalls.length > 0 ? turn.toolCalls : null,
        latencyMs: turn.latencyMs,
      });

      await db
        .update(devices)
        .set({ status: 'online', lastSeenAt: new Date(), lastConversationAt: new Date() })
        .where(eq(devices.id, device.id));

      await db
        .update(agents)
        .set({ lastConversationAt: new Date(), updatedAt: new Date() })
        .where(eq(agents.id, agent.id));

      const builtin = findBuiltinVoice(agent.voiceId);
      let prebuiltVoice: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr' =
        builtin?.prebuiltVoice || 'Charon';
      let stylePrompt = builtin?.style || '';
      let useVoiceDesignModel = false;

      if (!builtin) {
        const [cloned] = await db
          .select()
          .from(clonedVoices)
          .where(and(eq(clonedVoices.id, agent.voiceId), eq(clonedVoices.userId, device.userId)))
          .limit(1);
        if (cloned) {
          prebuiltVoice =
            (cloned.baseVoice as 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr') || 'Charon';
          stylePrompt = cloned.stylePrompt;
          useVoiceDesignModel = true;
        }
      }

      const tts = await synthesizeSpeechWithGemini({
        text: turn.replyText,
        voiceName: prebuiltVoice,
        stylePrompt,
        replySpeed: agent.replySpeed,
        replyPitch: agent.replyPitch,
        useVoiceDesignModel,
        userId: device.userId,
        agentId: agent.id,
        deviceId: device.id,
      });

      res.json({
        transcript: userText,
        replyText: turn.replyText,
        wavBase64: tts.wavBase64,
        sampleRate: 24000,
        iotCommands: turn.iotCommands,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Device voice turn failed.' });
    }
  });

  // =========================================================================
  // Built-in MCP (Model Context Protocol) JSON-RPC 2.0 Endpoint
  // =========================================================================
  app.post('/api/mcp', async (req, res) => {
    try {
      const token =
        String(req.query.token || '').trim() ||
        (req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : '');
      if (!token) {
        res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'MCP token required' } });
        return;
      }

      const db = getDb();
      const [agent] = await db.select().from(agents).where(eq(agents.mcpToken, token)).limit(1);
      if (!agent) {
        res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Invalid MCP token' } });
        return;
      }

      const { id, method, params } = req.body || {};

      if (method === 'initialize') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            serverInfo: { name: 'DialogMachine-MCP', version: '2.0.0' },
            capabilities: { tools: {} },
          },
        });
        return;
      }

      if (method === 'tools/list') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            tools: [
              {
                name: 'control_iot_gpio',
                description: 'Control bound embedded device GPIO actuator',
                inputSchema: {
                  type: 'object',
                  properties: {
                    pinName: { type: 'string' },
                    gpio: { type: 'number' },
                    value: { type: 'number' },
                  },
                },
              },
              {
                name: 'kb_search',
                description: 'Search agent knowledge base',
                inputSchema: {
                  type: 'object',
                  properties: { query: { type: 'string' } },
                  required: ['query'],
                },
              },
            ],
          },
        });
        return;
      }

      if (method === 'tools/call') {
        const toolName = String(params?.name || '');
        const args = (params?.arguments || {}) as Record<string, unknown>;
        if (toolName === 'kb_search' && agent.knowledgeBaseId) {
          const results = await retrieveKnowledgeChunks(
            agent.knowledgeBaseId,
            String(args.query || ''),
            3
          );
          res.json({
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: JSON.stringify(results) }] },
          });
          return;
        }
        res.json({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: `Executed ${toolName}` }] },
        });
        return;
      }

      res.status(400).json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: err instanceof Error ? err.message : 'MCP internal error' },
      });
    }
  });

  // =========================================================================
  // System Monitoring Logs
  // =========================================================================
  app.get('/api/logs', requireUserAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const limit = Number(req.query.limit || 120);
      const logs = await querySystemLogs(req.user!.id, limit);
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load logs.' });
    }
  });

  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: `File too large. Maximum allowed upload size is ${Math.round(MAX_KB_UPLOAD_BYTES / (1024 * 1024))} MB.`,
          });
          return;
        }
        res.status(400).json({ error: `Upload error: ${err.message}` });
        return;
      }
      const typedErr = err as { type?: string; status?: number; message?: string };
      if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
        res.status(413).json({ error: 'Uploaded payload exceeds the 50 MB limit.' });
        return;
      }
      res.status(typedErr?.status || 500).json({
        error: typedErr?.message || 'Unexpected server error.',
      });
    }
  );

  // =========================================================================
  // Vite / Static Frontend Serving
  // =========================================================================
  const server = http.createServer(app);

  // WebSocket server for live log streaming (User JWT authenticated)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
    if (url.pathname === '/ws/logs') {
      const token = url.searchParams.get('token') || '';
      const userPayload = verifyUserTokenString(token);
      if (!userPayload) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        (ws as unknown as { userId: string }).userId = userPayload.sub;
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    const userId = (ws as unknown as { userId?: string }).userId;
    const unsub = subscribeLogs((entry) => {
      if (ws.readyState === ws.OPEN && (!entry.userId || entry.userId === userId)) {
        ws.send(JSON.stringify(entry));
      }
    });
    ws.on('close', unsub);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[DialogMachine Console] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[DialogMachine Fatal Boot Error]', err);
  process.exit(1);
});
