import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db/index.ts';
import {
  agentMemories,
  agentSpeakers,
  customLlmProviders,
  devices,
  kbChunks,
  type McpServerConfig,
} from '../db/schema.ts';
import { decryptSecret } from './crypto.ts';
import { writeSystemLog } from './logger.ts';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Pre-recorded audio transcription (gemini-3.5-transcribe) requires v1beta when SDK >= 3.0.0 defaults to v1.
const sttAi = ttsAi;

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('"code":503') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('"code":429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('fetch failed')
  );
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientGeminiError(err)) {
        const delayMs = 600 * attempt + Math.floor(Math.random() * 250);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export interface VoiceOption {
  id: string;
  label: string;
  prebuiltVoice: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr';
  language: 'Indonesian' | 'English';
  gender: 'Male' | 'Female';
  style: string;
  isCloned?: boolean;
}

export const BUILTIN_VOICES: VoiceOption[] = [
  {
    id: 'id-male',
    label: 'Suara Laki-laki Indonesia (Male)',
    prebuiltVoice: 'Charon',
    language: 'Indonesian',
    gender: 'Male',
    style:
      'Natural, clear, authoritative Indonesian male voice with native Indonesian pronunciation',
  },
  {
    id: 'id-female',
    label: 'Suara Perempuan Indonesia (Female)',
    prebuiltVoice: 'Kore',
    language: 'Indonesian',
    gender: 'Female',
    style:
      'Warm, articulate, friendly Indonesian female voice with native Indonesian pronunciation',
  },
  {
    id: 'en-male',
    label: 'English Male Voice',
    prebuiltVoice: 'Fenrir',
    language: 'English',
    gender: 'Male',
    style:
      'Crisp, articulate, natural English male voice with standard English pronunciation',
  },
  {
    id: 'en-female',
    label: 'English Female Voice',
    prebuiltVoice: 'Zephyr',
    language: 'English',
    gender: 'Female',
    style:
      'Clear, natural, engaging English female voice with standard English pronunciation',
  },
];

export function findBuiltinVoice(voiceId: string): VoiceOption | undefined {
  const direct = BUILTIN_VOICES.find((v) => v.id === voiceId);
  if (direct) return direct;
  switch (voiceId) {
    case 'Charon':
      return BUILTIN_VOICES[0];
    case 'Kore':
      return BUILTIN_VOICES[1];
    case 'Fenrir':
    case 'Puck':
      return BUILTIN_VOICES[2];
    case 'Zephyr':
      return BUILTIN_VOICES[3];
    default:
      return undefined;
  }
}

export function resolveModelId(uiModel: string): string {
  switch (uiModel) {
    case 'gemini-3.1-flash-lite':
      return 'gemini-3.1-flash-lite';
    case 'gemini-4-hydrogen':
    case 'DialogMachine Lite':
    default:
      return 'gemini-4-hydrogen';
  }
}

// Validate external URLs against SSRF (public HTTPS only, block private/loopback/metadata ranges)
export function validateSafeExternalUrl(rawUrl: string, label = 'External URL'): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`${label} must use HTTPS.`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Private or loopback network hosts are blocked.');
  }
  return parsed;
}

export function buildMcpRequestHeaders(
  mcpConfig?: Partial<McpServerConfig> | null,
  overrideSecret?: string | null
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };

  if (mcpConfig?.customHeaders && typeof mcpConfig.customHeaders === 'object') {
    for (const [k, v] of Object.entries(mcpConfig.customHeaders)) {
      const cleanKey = k.trim();
      if (cleanKey && typeof v === 'string' && cleanKey.toLowerCase() !== 'host') {
        headers[cleanKey] = v;
      }
    }
  }

  const secret =
    overrideSecret && overrideSecret.trim()
      ? overrideSecret.trim()
      : decryptSecret(mcpConfig?.authSecretEnc);

  if (secret) {
    if (mcpConfig?.authType === 'bearer') {
      headers['Authorization'] = `Bearer ${secret}`;
    } else if (mcpConfig?.authType === 'api-key') {
      const hdrName = (mcpConfig.apiKeyHeader || 'X-API-Key').trim() || 'X-API-Key';
      headers[hdrName] = secret;
    } else if (mcpConfig?.authType === 'basic') {
      const encoded = Buffer.from(`${mcpConfig.username || ''}:${secret}`).toString('base64');
      headers['Authorization'] = `Basic ${encoded}`;
    }
  }

  return headers;
}

export async function callExternalMcpRpc(params: {
  url: string;
  mcpConfig?: Partial<McpServerConfig> | null;
  overrideSecret?: string | null;
  method: string;
  rpcParams?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const safeUrl = validateSafeExternalUrl(params.url, 'External MCP Server URL');
  const headers = buildMcpRequestHeaders(params.mcpConfig, params.overrideSecret);
  const timeoutMs = Math.min(Math.max(Number(params.mcpConfig?.timeoutMs || 8000), 2000), 20000);

  const resp = await fetch(safeUrl.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: params.method,
      params: params.rpcParams || {},
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`MCP server returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`);
  }

  const contentType = resp.headers.get('content-type') || '';
  const rawText = await resp.text();

  if (contentType.includes('text/event-stream') || rawText.trimStart().startsWith('event:') || rawText.trimStart().startsWith('data:')) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]');
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]) as Record<string, unknown>;
      } catch {
        // try earlier data line
      }
    }
  }

  return JSON.parse(rawText) as Record<string, unknown>;
}

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  language?: string;
  userId?: string;
  agentId?: string;
  deviceId?: string;
}): Promise<string> {
  const start = Date.now();
  const cleanMimeType = (params.mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
  const prompt = params.language
    ? `Transcribe this spoken audio accurately into text. Primary language hint: ${params.language}. Return only the verbatim transcription without extra commentary.`
    : 'Transcribe this spoken audio accurately into text. Return only the verbatim transcription.';

  const audioPart = {
    inlineData: {
      mimeType: cleanMimeType,
      data: params.audioBase64,
    },
  };

  let response;
  try {
    response = await withGeminiRetry(() =>
      sttAi.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [audioPart, { text: prompt }],
        },
      })
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Fallback to multimodal gemini-4-hydrogen if gemini-3.5-transcribe is unavailable for the project/endpoint
    if (msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('is not found')) {
      await writeSystemLog({
        userId: params.userId,
        agentId: params.agentId,
        deviceId: params.deviceId,
        level: 'WARN',
        category: 'STT',
        message: `gemini-3.5-transcribe unavailable on current endpoint; falling back to gemini-4-hydrogen (${msg.slice(0, 120)})`,
      });
      response = await withGeminiRetry(() =>
        sttAi.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [audioPart, { text: prompt }],
          },
        })
      );
    } else {
      throw err;
    }
  }

  const text = (response.text || '').trim();
  await writeSystemLog({
    userId: params.userId,
    agentId: params.agentId,
    deviceId: params.deviceId,
    category: 'STT',
    message: `Transcribed audio (${Date.now() - start}ms): "${text.slice(0, 80)}"`,
  });

  return text;
}

export async function analyzeVoiceSample(params: {
  audioBase64: string;
  mimeType: string;
  name: string;
  language: string;
}): Promise<string> {
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType,
            data: params.audioBase64,
          },
        },
        {
          text: `Analyze this voice sample for voice cloning persona "${params.name}" (${params.language}). Describe pitch, timbre, speaking pace, warmth, cadence, and accent in 1-2 concise sentences suitable for a TTS style directive.`,
        },
      ],
    },
  });

  return (
    response.text?.trim() ||
    `Natural, expressive ${params.language} voice persona modeled after ${params.name}`
  );
}

export async function synthesizeSpeechWithGemini(params: {
  text: string;
  voiceName: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr';
  stylePrompt?: string;
  replySpeed?: number;
  replyPitch?: number;
  useVoiceDesignModel?: boolean;
  userId?: string;
  agentId?: string;
  deviceId?: string;
}): Promise<{ wavBase64: string; mimeType: string }> {
  const start = Date.now();
  const speedDesc =
    (params.replySpeed ?? 50) < 35
      ? 'measured, slightly slower pace'
      : (params.replySpeed ?? 50) > 65
        ? 'brisk, responsive pace'
        : 'natural conversational pace';
  const pitchDesc =
    (params.replyPitch ?? 50) < 35
      ? 'deeper, lower vocal register'
      : (params.replyPitch ?? 50) > 65
        ? 'brighter, higher vocal register'
        : 'balanced pitch';

  const combinedStyle = [params.stylePrompt, speedDesc, pitchDesc]
    .filter(Boolean)
    .join(', ');

  const model = params.useVoiceDesignModel
    ? 'gemini-3.8-flash-tts'
    : 'gemini-3.8-flash-lite-tts';

  const response = await withGeminiRetry(() =>
    ttsAi.models.generateContent({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: params.text,
              speechMetadata: {
                style: combinedStyle || 'Clear, natural conversational voice',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName || 'Charon',
            },
          },
        },
      },
    })
  );

  const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) {
    throw new Error('TTS model did not return audio data.');
  }

  await writeSystemLog({
    userId: params.userId,
    agentId: params.agentId,
    deviceId: params.deviceId,
    category: 'TTS',
    message: `Synthesized speech with ${model}/${params.voiceName} (${Date.now() - start}ms)`,
  });

  return {
    wavBase64: inline.data,
    mimeType: inline.mimeType || 'audio/wav',
  };
}

export async function embedTextForKb(text: string): Promise<number[] | null> {
  try {
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: [text],
    });
    const values = res.embeddings?.[0]?.values;
    return Array.isArray(values) ? values : null;
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export async function retrieveKnowledgeChunks(
  knowledgeBaseId: string,
  query: string,
  topK = 4
): Promise<Array<{ id: string; content: string; score: number }>> {
  const db = getDb();
  const chunks = await db
    .select()
    .from(kbChunks)
    .where(eq(kbChunks.knowledgeBaseId, knowledgeBaseId));

  if (chunks.length === 0) return [];

  const queryEmbedding = await embedTextForKb(query);
  const queryTerms = query
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 2);

  const scored = chunks.map((chunk) => {
    let score = 0;
    if (queryEmbedding && Array.isArray(chunk.embedding)) {
      score = cosineSimilarity(queryEmbedding, chunk.embedding);
    } else if (queryTerms.length > 0) {
      const lower = chunk.content.toLowerCase();
      let hits = 0;
      for (const term of queryTerms) {
        if (lower.includes(term)) hits++;
      }
      score = hits / queryTerms.length;
    }
    return { id: chunk.id, content: chunk.content, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).filter((c) => c.score > 0.05 || scored.indexOf(c) === 0);
}

async function fetchRealWeather(location: string): Promise<Record<string, unknown>> {
  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`
    );
    const geoJson = (await geoRes.json()) as {
      results?: Array<{ name: string; country: string; latitude: number; longitude: number }>;
    };
    const place = geoJson.results?.[0];
    if (!place) {
      return { error: `Location "${location}" not found.` };
    }

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code`
    );
    const wxJson = (await wxRes.json()) as {
      current?: {
        temperature_2m: number;
        relative_humidity_2m: number;
        wind_speed_10m: number;
        weather_code: number;
      };
    };

    return {
      location: `${place.name}, ${place.country}`,
      temperatureC: wxJson.current?.temperature_2m,
      humidityPercent: wxJson.current?.relative_humidity_2m,
      windSpeedKmh: wxJson.current?.wind_speed_10m,
      weatherCode: wxJson.current?.weather_code,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Weather lookup failed' };
  }
}

export interface AgentTurnTrace {
  modelUsed: string;
  kbHitsCount: number;
  memoryCount: number;
  speakerCount: number;
  mcpUsed: boolean;
  llmMs: number;
}

export interface AgentTurnResult {
  replyText: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown>; result?: unknown }>;
  iotCommands: Array<{ gpio: number; name: string; action: string; value: number }>;
  latencyMs: number;
  trace: AgentTurnTrace;
}

function toOpenAiJsonSchema(decl: FunctionDeclaration): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const rawProps = (decl.parameters?.properties || {}) as Record<
    string,
    { type?: string; description?: string }
  >;
  for (const [k, v] of Object.entries(rawProps)) {
    const t = String(v.type || 'string').toLowerCase();
    props[k] = {
      type: t === 'number' ? 'number' : t === 'boolean' ? 'boolean' : 'string',
      description: v.description || '',
    };
  }
  return {
    type: 'function',
    function: {
      name: decl.name,
      description: decl.description || '',
      parameters: {
        type: 'object',
        properties: props,
        required: decl.parameters?.required || [],
      },
    },
  };
}

export async function runAgentTurn(params: {
  agent: {
    id: string;
    userId: string;
    name: string;
    language: string;
    roleIntro: string;
    llmModel: string;
    minorMode: boolean;
    memoryEnabled: boolean;
    knowledgeBaseId: string | null;
    mcpExternalUrl: string | null;
    mcpConfig?: McpServerConfig | null;
    officialServices: {
      weather: boolean;
      music: boolean;
      knowledgeBase: boolean;
      webSearch: boolean;
      iotControl: boolean;
    };
  };
  deviceId?: string | null;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userText: string;
}): Promise<AgentTurnResult> {
  const start = Date.now();
  const db = getDb();

  // 1. Load persistent context memories if enabled
  let memorySection = '';
  let memoryCount = 0;
  if (params.agent.memoryEnabled) {
    const memories = await db
      .select()
      .from(agentMemories)
      .where(eq(agentMemories.agentId, params.agent.id));
    memoryCount = memories.length;
    if (memories.length > 0) {
      memorySection =
        '\n\n## Persistent User Context Memory\n' +
        memories.map((m) => `- ${m.memoryKey}: ${m.content}`).join('\n');
    }
  }

  // 2. Load linked Speaker Recognition profiles
  const speakers = await db
    .select({
      name: agentSpeakers.name,
      description: agentSpeakers.description,
    })
    .from(agentSpeakers)
    .where(eq(agentSpeakers.agentId, params.agent.id));
  const speakerSection =
    speakers.length > 0
      ? '\n\n## Registered Speaker Profiles\n' +
        speakers.map((s) => `- ${s.name}: ${s.description || 'Authorized voice profile'}`).join('\n')
      : '';

  // 3. Retrieve Knowledge Base RAG chunks if enabled
  let kbSection = '';
  let kbHitsCount = 0;
  if (params.agent.officialServices.knowledgeBase && params.agent.knowledgeBaseId) {
    const chunks = await retrieveKnowledgeChunks(params.agent.knowledgeBaseId, params.userText, 4);
    kbHitsCount = chunks.length;
    if (chunks.length > 0) {
      kbSection =
        '\n\n## Knowledge Base Context\n' +
        chunks
          .map((c, idx) => `[Excerpt ${idx + 1} | relevance=${c.score.toFixed(2)}]\n${c.content}`)
          .join('\n\n');
    }
  }

  // 4. Load bound Embedded Device hardware & IoT GPIO map
  let targetDevice: typeof devices.$inferSelect | undefined;
  if (params.deviceId) {
    const [dev] = await db
      .select()
      .from(devices)
      .where(eq(devices.id, params.deviceId))
      .limit(1);
    targetDevice = dev;
  } else {
    const [dev] = await db
      .select()
      .from(devices)
      .where(eq(devices.agentId, params.agent.id))
      .limit(1);
    targetDevice = dev;
  }

  const iotPins = targetDevice?.hardwareConfig?.iotPins || [
    { name: 'relay_1', gpio: 14, type: 'digital_out' },
    { name: 'fan_pwm', gpio: 18, type: 'pwm' },
  ];

  const deviceSection = targetDevice
    ? `\n\n## Bound Embedded Hardware (${targetDevice.name}, MAC ${targetDevice.macAddress})\nAvailable IoT GPIO actuators: ${JSON.stringify(iotPins)}. Current state: ${JSON.stringify(targetDevice.iotState)}.`
    : `\n\n## Simulated Embedded IoT Pins\nAvailable IoT GPIO pins: ${JSON.stringify(iotPins)}.`;

  const minorSafety = params.agent.minorMode
    ? '\n\n## Safety Policy\nMinor mode is ENABLED. Keep all replies strictly age-appropriate, educational, and supportive.'
    : '';

  const systemInstruction = [
    params.agent.roleIntro ||
      `You are ${params.agent.name}, an intelligent embedded edge AI voice assistant.`,
    `Always respond in ${params.agent.language} unless the user explicitly speaks or requests another language. Keep voice replies concise, clear, and conversational (1-4 sentences unless technical detail is requested).`,
    minorSafety,
    memorySection,
    speakerSection,
    kbSection,
    deviceSection,
  ]
    .filter(Boolean)
    .join('\n');

  // 5. Build Function Declarations (Skills & IoT & MCP)
  const declarations: FunctionDeclaration[] = [];

  if (params.agent.officialServices.iotControl) {
    declarations.push({
      name: 'control_iot_gpio',
      description:
        'Control an IoT GPIO pin (relay, LED, actuator, PWM) on the bound embedded device.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          pinName: {
            type: Type.STRING,
            description: 'Logical name of the IoT pin, e.g. relay_1 or fan_pwm',
          },
          gpio: {
            type: Type.NUMBER,
            description: 'Hardware GPIO pin number',
          },
          action: {
            type: Type.STRING,
            description: 'Action: "on", "off", "toggle", or "pwm"',
          },
          value: {
            type: Type.NUMBER,
            description: 'Digital value (0 or 1) or PWM duty (0-255)',
          },
        },
        required: ['action'],
      },
    });
  }

  if (params.agent.officialServices.weather) {
    declarations.push({
      name: 'get_weather',
      description: 'Fetch current live weather conditions for a city.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          location: {
            type: Type.STRING,
            description: 'City name, e.g. Jakarta, Surabaya, London',
          },
        },
        required: ['location'],
      },
    });
  }

  if (params.agent.officialServices.music) {
    declarations.push({
      name: 'play_music_tone',
      description: 'Play a synthesized musical chime or melody on the embedded DAC output.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          melody: {
            type: Type.STRING,
            description: 'Melody preset: "chime", "alert", "lullaby", or "success"',
          },
        },
        required: ['melody'],
      },
    });
  }

  if (params.agent.memoryEnabled) {
    declarations.push({
      name: 'save_context_memory',
      description:
        'Save an important user preference, project fact, or hardware note to persistent memory.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          memoryKey: {
            type: Type.STRING,
            description: 'Short snake_case key, e.g. hobby_fpga or favorite_pinout',
          },
          content: {
            type: Type.STRING,
            description: 'Fact to remember about the user or project',
          },
        },
        required: ['memoryKey', 'content'],
      },
    });
  }

  if (params.agent.mcpExternalUrl) {
    declarations.push({
      name: 'call_mcp_tool',
      description:
        'Execute a remote MCP (Model Context Protocol) JSON-RPC tool on the configured external MCP server.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          toolName: { type: Type.STRING, description: 'MCP tool name to call' },
          argumentsJson: { type: Type.STRING, description: 'JSON encoded tool arguments' },
        },
        required: ['toolName'],
      },
    });
  }

  const toolCallsExecuted: AgentTurnResult['toolCalls'] = [];
  const iotCommands: AgentTurnResult['iotCommands'] = [];
  let mcpUsed = false;

  const executeToolCall = async (
    name: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> => {
    let toolResult: Record<string, unknown> = { ok: true };

    if (name === 'control_iot_gpio') {
      const pinName = String(args.pinName || 'relay_1');
      const matchedPin = iotPins.find((p) => p.name === pinName) || iotPins[0];
      const gpio = typeof args.gpio === 'number' ? args.gpio : matchedPin?.gpio ?? 14;
      const action = String(args.action || 'on');
      const value =
        typeof args.value === 'number' ? args.value : action === 'off' ? 0 : 1;

      iotCommands.push({ gpio, name: pinName, action, value });

      if (targetDevice) {
        const nextState = {
          ...(targetDevice.iotState || {}),
          [pinName]: { gpio, action, value, updatedAt: new Date().toISOString() },
        };
        await db
          .update(devices)
          .set({ iotState: nextState })
          .where(and(eq(devices.id, targetDevice.id), eq(devices.userId, params.agent.userId)));
      }

      await writeSystemLog({
        userId: params.agent.userId,
        agentId: params.agent.id,
        deviceId: targetDevice?.id,
        category: 'IOT',
        message: `IoT GPIO command: ${pinName} (GPIO ${gpio}) -> ${action} (${value})`,
      });

      toolResult = { ok: true, gpio, pinName, action, value };
    } else if (name === 'get_weather') {
      toolResult = await fetchRealWeather(String(args.location || 'Jakarta'));
    } else if (name === 'play_music_tone') {
      const melody = String(args.melody || 'chime');
      toolResult = { ok: true, melody, output: 'PCM5102A I2S DAC' };
    } else if (name === 'save_context_memory') {
      const memoryKey = String(args.memoryKey || 'note').slice(0, 64);
      const content = String(args.content || '').slice(0, 500);
      if (content) {
        await db.insert(agentMemories).values({
          agentId: params.agent.id,
          memoryKey,
          content,
        });
      }
      toolResult = { ok: true, saved: memoryKey };
    } else if (name === 'call_mcp_tool' && params.agent.mcpExternalUrl) {
      mcpUsed = true;
      try {
        const parsedArgs = args.argumentsJson
          ? JSON.parse(String(args.argumentsJson))
          : {};
        toolResult = await callExternalMcpRpc({
          url: params.agent.mcpExternalUrl,
          mcpConfig: params.agent.mcpConfig,
          method: 'tools/call',
          rpcParams: {
            name: String(args.toolName),
            arguments: parsedArgs,
          },
        });
        await writeSystemLog({
          userId: params.agent.userId,
          agentId: params.agent.id,
          category: 'MCP',
          message: `Executed external MCP tool "${String(args.toolName)}"`,
        });
      } catch (err) {
        toolResult = { error: err instanceof Error ? err.message : 'MCP call failed' };
      }
    }

    toolCallsExecuted.push({ name, args, result: toolResult });
    return toolResult;
  };

  let replyText = '';
  let resolvedModelLabel = params.agent.llmModel;

  // 6A. Custom 3rd-party OpenAI-compatible LLM provider
  if (params.agent.llmModel.startsWith('custom:')) {
    const providerId = params.agent.llmModel.slice(7);
    const [provider] = await db
      .select()
      .from(customLlmProviders)
      .where(
        and(
          eq(customLlmProviders.id, providerId),
          eq(customLlmProviders.userId, params.agent.userId)
        )
      )
      .limit(1);

    if (!provider) {
      throw new Error(
        'Selected custom OpenAI-compatible language model was not found. Please pick another model.'
      );
    }

    const safeUrl = validateSafeExternalUrl(provider.baseUrl, 'OpenAI-compatible Base URL');
    const completionsUrl = `${safeUrl.toString().replace(/\/$/, '')}/chat/completions`;
    const apiKey = decryptSecret(provider.apiKeyEnc);
    const extraHeadersRaw = decryptSecret(provider.extraHeadersEnc);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (extraHeadersRaw) {
      try {
        const parsed = JSON.parse(extraHeadersRaw) as Record<string, string>;
        for (const [k, v] of Object.entries(parsed)) {
          if (k && typeof v === 'string') headers[k] = v;
        }
      } catch {
        // ignore invalid extra headers json
      }
    }
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const messagesPayload: Array<Record<string, unknown>> = [
      { role: 'system', content: systemInstruction },
      ...params.history.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      })),
      { role: 'user', content: params.userText },
    ];

    const openAiTools = declarations.map(toOpenAiJsonSchema);
    const temperature = Math.min(Math.max((provider.temperature ?? 70) / 100, 0), 2);
    resolvedModelLabel = `${provider.name} (${provider.modelId})`;

    const invokeOpenAi = async (includeTools: boolean) => {
      const body: Record<string, unknown> = {
        model: provider.modelId,
        messages: messagesPayload,
        temperature,
      };
      if (includeTools && openAiTools.length > 0) {
        body.tools = openAiTools;
      }
      return fetch(completionsUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
      });
    };

    let resp = await invokeOpenAi(openAiTools.length > 0);
    if (!resp.ok && resp.status === 400 && openAiTools.length > 0) {
      // Fallback for OpenAI-compatible endpoints without function calling support
      resp = await invokeOpenAi(false);
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(
        `Custom LLM (${provider.name}) error HTTP ${resp.status}: ${errText.slice(0, 180)}`
      );
    }

    const data = (await resp.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type?: string;
            function?: { name: string; arguments?: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    replyText = (msg?.content || '').trim();

    if (msg?.tool_calls && msg.tool_calls.length > 0) {
      messagesPayload.push({
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.tool_calls,
      });

      for (const tc of msg.tool_calls) {
        const fnName = tc.function?.name || 'unknown';
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolResult = await executeToolCall(fnName, parsedArgs);
        messagesPayload.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult),
        });
      }

      const resp2 = await fetch(completionsUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: provider.modelId,
          messages: messagesPayload,
          temperature,
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (resp2.ok) {
        const data2 = (await resp2.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        replyText = (data2.choices?.[0]?.message?.content || replyText || 'Done.').trim();
      }
    }
  } else {
    // 6B. Built-in Gemini Models
    const tools: Array<Record<string, unknown>> = [];
    if (params.agent.officialServices.webSearch) {
      tools.push({ googleSearch: {} });
    }
    if (declarations.length > 0) {
      tools.push({ functionDeclarations: declarations });
    }

    const contents = [
      ...params.history.slice(-10).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      { role: 'user', parts: [{ text: params.userText }] },
    ];

    const modelId = resolveModelId(params.agent.llmModel);
    resolvedModelLabel = modelId;
    const config: Record<string, unknown> = {
      systemInstruction,
    };
    if (tools.length > 0) {
      config.tools = tools;
      if (params.agent.officialServices.webSearch && declarations.length > 0) {
        config.toolConfig = { includeServerSideToolInvocations: true };
      }
    }

    const response1 = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: modelId,
        contents,
        config,
      })
    );

    const fnCalls = response1.functionCalls;
    replyText = (response1.text || '').trim();

    const firstCandidateContent = response1.candidates?.[0]?.content;
    if (fnCalls && fnCalls.length > 0 && firstCandidateContent) {
      const functionResponses: Array<{
        functionResponse: { id?: string; name: string; response: Record<string, unknown> };
      }> = [];

      for (const call of fnCalls) {
        const args = (call.args || {}) as Record<string, unknown>;
        const toolResult = await executeToolCall(call.name || 'unknown', args);
        functionResponses.push({
          functionResponse: {
            id: call.id,
            name: call.name || 'unknown',
            response: toolResult,
          },
        });
      }

      const response2 = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: modelId,
          contents: [
            ...contents,
            firstCandidateContent,
            { role: 'user', parts: functionResponses },
          ],
          config,
        })
      );
      replyText = (response2.text || replyText || 'Done.').trim();
    }
  }

  const latencyMs = Date.now() - start;
  await writeSystemLog({
    userId: params.agent.userId,
    agentId: params.agent.id,
    deviceId: params.deviceId,
    category: 'LLM',
    message: `Agent "${params.agent.name}" replied via ${resolvedModelLabel} in ${latencyMs}ms`,
    metadata: { toolCalls: toolCallsExecuted.map((t) => t.name) },
  });

  return {
    replyText: replyText || 'I processed your request.',
    toolCalls: toolCallsExecuted,
    iotCommands,
    latencyMs,
    trace: {
      modelUsed: resolvedModelLabel,
      kbHitsCount,
      memoryCount,
      speakerCount: speakers.length,
      mcpUsed,
      llmMs: latencyMs,
    },
  };
}
