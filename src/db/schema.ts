import {
  pgSchema,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core';

export const dmSchema = pgSchema('dialogmachine');

export interface OfficialServicesConfig {
  weather: boolean;
  music: boolean;
  knowledgeBase: boolean;
  webSearch: boolean;
  iotControl: boolean;
}

export interface McpServerConfig {
  transport: 'streamable-http' | 'sse' | 'json-rpc';
  authType: 'none' | 'bearer' | 'api-key' | 'basic';
  apiKeyHeader?: string;
  username?: string;
  authSecretEnc?: string | null;
  authSecretHint?: string | null;
  customHeaders?: Record<string, string>;
  timeoutMs?: number;
}

export interface HardwareConfig {
  mic: {
    model: 'INMP441';
    bclkPin: number;
    wsPin: number;
    sdPin: number;
    sampleRate: number;
  };
  dac: {
    model: 'PCM5102A';
    bclkPin: number;
    lrckPin: number;
    doutPin: number;
    sampleRate: number;
  };
  display: {
    model: 'ST7735_128x128' | 'SSD1306_128x64' | 'SSD1306_128x32' | 'SH1106_128x64' | 'NONE';
    mosiPin?: number;
    sclkPin?: number;
    csPin?: number;
    dcPin?: number;
    rstPin?: number;
    blPin?: number;
    sdaPin?: number;
    sclPin?: number;
    i2cAddress?: string;
  };
  pttPin: number;
  audioTestPin?: number;
  audioTestSineTone?: number;
  ledPin: number;
  iotPins: Array<{
    name: string;
    gpio: number;
    type: 'digital_out' | 'pwm' | 'digital_in';
  }>;
}

export type DisplayModelId =
  | 'ST7735_128x128'
  | 'SSD1306_128x64'
  | 'SSD1306_128x32'
  | 'SH1106_128x64'
  | 'NONE';

export type DisplayElementType =
  | 'text'
  | 'rect'
  | 'roundRect'
  | 'circle'
  | 'line'
  | 'image'
  | 'waveform'
  | 'progress';

export interface DisplayBackground {
  mode: 'solid' | 'gradient' | 'image';
  color: string;
  gradientEndColor?: string;
  assetKey?: string | null;
  dither?: boolean;
}

export interface DisplayElement {
  id: string;
  name: string;
  type: DisplayElementType;
  visible: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  fillColor?: string;
  useFill?: boolean;
  useStroke?: boolean;
  radius?: number;
  text?: string;
  binding?: string;
  fontSize?: 1 | 2 | 3;
  align?: 'left' | 'center' | 'right';
  wrap?: boolean;
  maxLines?: number;
  assetKey?: string | null;
  progressValue?: number;
}

export interface DisplayLayoutSpec {
  background: DisplayBackground;
  elements: DisplayElement[];
}

export const users = dmSchema.table('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('admin'),
  language: text('language').notNull().default('en'),
  theme: text('theme').notNull().default('light'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const knowledgeBases = dmSchema.table('knowledge_bases', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const kbDocuments = dmSchema.table('kb_documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  knowledgeBaseId: uuid('knowledge_base_id')
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  fileSize: integer('file_size').notNull().default(0),
  mimeType: text('mime_type').notNull().default('text/plain'),
  storageKey: text('storage_key'),
  parsingStatus: text('parsing_status').notNull().default('Parsed'),
  chunkCount: integer('chunk_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const kbChunks = dmSchema.table('kb_chunks', {
  id: uuid('id').defaultRandom().primaryKey(),
  documentId: uuid('document_id')
    .notNull()
    .references(() => kbDocuments.id, { onDelete: 'cascade' }),
  knowledgeBaseId: uuid('knowledge_base_id')
    .notNull()
    .references(() => knowledgeBases.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  embedding: jsonb('embedding').$type<number[] | null>(),
  tokenCount: integer('token_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const clonedVoices = dmSchema.table('cloned_voices', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  language: text('language').notNull().default('Indonesian'),
  gender: text('gender').notNull().default('Male'),
  baseVoice: text('base_voice').notNull().default('Charon'),
  stylePrompt: text('style_prompt').notNull(),
  sampleMimeType: text('sample_mime_type'),
  sampleStorageKey: text('sample_storage_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const customLlmProviders = dmSchema.table('custom_llm_providers', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  modelId: text('model_id').notNull(),
  apiKeyEnc: text('api_key_enc'),
  apiKeyHint: text('api_key_hint'),
  extraHeadersEnc: text('extra_headers_enc'),
  temperature: integer('temperature').notNull().default(70),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const agents = dmSchema.table('agents', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  avatarColor: text('avatar_color').notNull().default('blue'),
  language: text('language').notNull().default('Indonesian'),
  voiceId: text('voice_id').notNull().default('Charon'),
  voiceName: text('voice_name').notNull().default('Suara laki-laki (Male Voice)'),
  roleIntro: text('role_intro').notNull().default(''),
  customizeRole: boolean('customize_role').notNull().default(true),
  recognitionSpeed: integer('recognition_speed').notNull().default(50),
  replySpeed: integer('reply_speed').notNull().default(50),
  replyPitch: integer('reply_pitch').notNull().default(50),
  llmModel: text('llm_model').notNull().default('gemini-4-hydrogen'),
  sttModel: text('stt_model').notNull().default('gemini-3.5-transcribe'),
  ttsModel: text('tts_model').notNull().default('gemini-3.8-flash-lite-tts'),
  minorMode: boolean('minor_mode').notNull().default(false),
  memoryEnabled: boolean('memory_enabled').notNull().default(true),
  officialServices: jsonb('official_services')
    .$type<OfficialServicesConfig>()
    .notNull()
    .default({
      weather: true,
      music: true,
      knowledgeBase: true,
      webSearch: false,
      iotControl: true,
    }),
  knowledgeBaseId: uuid('knowledge_base_id').references(() => knowledgeBases.id, {
    onDelete: 'set null',
  }),
  mcpToken: text('mcp_token').notNull(),
  mcpExternalUrl: text('mcp_external_url'),
  mcpConfig: jsonb('mcp_config')
    .$type<McpServerConfig>()
    .notNull()
    .default({
      transport: 'streamable-http',
      authType: 'none',
      apiKeyHeader: 'X-API-Key',
      timeoutMs: 8000,
    }),
  mcpStatus: text('mcp_status').notNull().default('Not Connected'),
  lastConversationAt: timestamp('last_conversation_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const agentMemories = dmSchema.table('agent_memories', {
  id: uuid('id').defaultRandom().primaryKey(),
  agentId: uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' }),
  memoryKey: text('memory_key').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const agentSpeakers = dmSchema.table('agent_speakers', {
  id: uuid('id').defaultRandom().primaryKey(),
  agentId: uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' }),
  clonedVoiceId: uuid('cloned_voice_id').references(() => clonedVoices.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  sampleMimeType: text('sample_mime_type'),
  sampleStorageKey: text('sample_storage_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const displayLayouts = dmSchema.table('display_layouts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  displayModel: text('display_model').notNull().default('ST7735_128x128'),
  width: integer('width').notNull().default(128),
  height: integer('height').notNull().default(128),
  spec: jsonb('spec').$type<DisplayLayoutSpec>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const devices = dmSchema.table('devices', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'set null' }),
  displayLayoutId: uuid('display_layout_id').references(() => displayLayouts.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  boardType: text('board_type').notNull().default('esp32s3-breadboard'),
  chipModel: text('chip_model').notNull().default('ESP32-S3'),
  macAddress: text('mac_address').notNull().unique(),
  firmwareVersion: text('firmware_version').notNull().default('2.6.0'),
  accessAgreement: text('access_agreement').notNull().default('JWT Secured'),
  otaEnabled: boolean('ota_enabled').notNull().default(true),
  deviceTokenJti: text('device_token_jti').notNull(),
  deviceTokenHash: text('device_token_hash').notNull(),
  hardwareConfig: jsonb('hardware_config').$type<HardwareConfig>().notNull(),
  iotState: jsonb('iot_state').$type<Record<string, unknown>>().notNull().default({}),
  status: text('status').notNull().default('offline'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  lastConversationAt: timestamp('last_conversation_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const conversations = dmSchema.table('conversations', {
  id: uuid('id').defaultRandom().primaryKey(),
  agentId: uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  modelUsed: text('model_used').notNull().default('gemini-4-hydrogen'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const messages = dmSchema.table('messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  conversationId: uuid('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  audioTranscript: text('audio_transcript'),
  toolCalls: jsonb('tool_calls').$type<Array<{ name: string; args: Record<string, unknown>; result?: unknown }> | null>(),
  latencyMs: integer('latency_ms'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const firmwareBuilds = dmSchema.table('firmware_builds', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  displayLayoutId: uuid('display_layout_id').references(() => displayLayouts.id, {
    onDelete: 'set null',
  }),
  chipModel: text('chip_model').notNull().default('ESP32-S3'),
  boardType: text('board_type').notNull(),
  boardId: text('board_id').notNull(),
  displayModel: text('display_model').notNull(),
  firmwareLanguage: text('firmware_language').notNull(),
  wakeWord: text('wake_word').notNull(),
  firmwareVersion: text('firmware_version').notNull().default('2.6.0'),
  commitHash: text('commit_hash').notNull(),
  status: text('status').notNull().default('Completed'),
  buildDurationMs: integer('build_duration_ms').notNull().default(0),
  hardwareConfig: jsonb('hardware_config').$type<HardwareConfig>().notNull(),
  sourceStorageKey: text('source_storage_key'),
  configStorageKey: text('config_storage_key'),
  uiHeaderStorageKey: text('ui_header_storage_key'),
  zipStorageKey: text('zip_storage_key'),
  logStorageKey: text('log_storage_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const systemLogs = dmSchema.table('system_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id'),
  deviceId: uuid('device_id'),
  agentId: uuid('agent_id'),
  level: text('level').notNull().default('INFO'),
  category: text('category').notNull(),
  message: text('message').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
