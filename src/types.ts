export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  language: string;
  theme: string;
}

export interface OfficialServicesConfig {
  weather: boolean;
  music: boolean;
  knowledgeBase: boolean;
  webSearch: boolean;
  iotControl: boolean;
}

export interface McpServerConfigClient {
  transport: 'streamable-http' | 'sse' | 'json-rpc';
  authType: 'none' | 'bearer' | 'api-key' | 'basic';
  apiKeyHeader: string;
  username: string;
  hasAuthSecret: boolean;
  authSecretHint: string | null;
  customHeaders: Record<string, string>;
  timeoutMs: number;
}

export interface CustomLlmProvider {
  id: string;
  userId: string;
  name: string;
  baseUrl: string;
  modelId: string;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  hasExtraHeaders: boolean;
  temperature: number;
  createdAt: string;
  updatedAt: string;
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

export interface AgentMemory {
  id: string;
  agentId: string;
  memoryKey: string;
  content: string;
  createdAt: string;
}

export interface AgentSpeaker {
  id: string;
  agentId: string;
  clonedVoiceId?: string | null;
  clonedVoiceName?: string | null;
  clonedVoiceLanguage?: string | null;
  clonedVoiceGender?: string | null;
  name: string;
  description: string;
  createdAt: string;
}

export type DisplayModelTarget =
  | 'ST7735_128x128'
  | 'SSD1306_128x64'
  | 'SSD1306_128x32'
  | 'SH1106_128x64';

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

export interface DisplayLayout {
  id: string;
  userId: string;
  name: string;
  displayModel: DisplayModelTarget;
  width: number;
  height: number;
  spec: DisplayLayoutSpec;
  createdAt: string;
  updatedAt: string;
}

export interface CompiledDisplayAsset {
  assetKey: string;
  width: number;
  height: number;
  isColor: boolean;
  previewPngBase64: string;
  rgb565Words?: number[];
  monoBytes?: number[];
}

export interface Device {
  id: string;
  userId: string;
  agentId: string | null;
  displayLayoutId?: string | null;
  name: string;
  boardType: string;
  chipModel: string;
  macAddress: string;
  firmwareVersion: string;
  accessAgreement: string;
  otaEnabled: boolean;
  deviceTokenJti: string;
  hardwareConfig: HardwareConfig;
  iotState: Record<string, { gpio: number; action: string; value: number; updatedAt: string }>;
  status: string;
  lastSeenAt: string | null;
  lastConversationAt: string | null;
  createdAt: string;
}

export interface Agent {
  id: string;
  userId: string;
  name: string;
  avatarColor: string;
  language: string;
  voiceId: string;
  voiceName: string;
  roleIntro: string;
  customizeRole: boolean;
  recognitionSpeed: number;
  replySpeed: number;
  replyPitch: number;
  llmModel: string;
  sttModel: string;
  ttsModel: string;
  minorMode: boolean;
  memoryEnabled: boolean;
  officialServices: OfficialServicesConfig;
  knowledgeBaseId: string | null;
  mcpToken: string;
  mcpExternalUrl: string | null;
  mcpConfig?: McpServerConfigClient;
  mcpStatus: string;
  lastConversationAt: string | null;
  createdAt: string;
  updatedAt: string;
  deviceCount: number;
  devices: Device[];
  memories: AgentMemory[];
  speakers: AgentSpeaker[];
}

export interface AgentTurnTrace {
  modelUsed: string;
  kbHitsCount: number;
  memoryCount: number;
  speakerCount: number;
  mcpUsed: boolean;
  llmMs: number;
}

export interface VoiceOption {
  id: string;
  label: string;
  prebuiltVoice: 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr';
  language: 'Indonesian' | 'English';
  gender: 'Male' | 'Female';
  style: string;
}

export interface ClonedVoice {
  id: string;
  name: string;
  language: string;
  gender: string;
  baseVoice: string;
  stylePrompt: string;
  sampleMimeType?: string | null;
  sampleStorageKey?: string | null;
  createdAt: string;
}

export interface KnowledgeBase {
  id: string;
  userId: string;
  name: string;
  description: string;
  enabled: boolean;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface KbDocument {
  id: string;
  knowledgeBaseId: string;
  name: string;
  fileSize: number;
  mimeType: string;
  storageKey?: string | null;
  parsingStatus: string;
  chunkCount: number;
  createdAt: string;
}

export interface KbChunk {
  id: string;
  chunkIndex: number;
  content: string;
  tokenCount: number;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  audioTranscript?: string | null;
  toolCalls?: Array<{ name: string; args: Record<string, unknown>; result?: unknown }> | null;
  latencyMs?: number | null;
  createdAt: string;
}

export interface Conversation {
  id: string;
  agentId: string;
  deviceId: string | null;
  title: string;
  modelUsed: string;
  createdAt: string;
  updatedAt: string;
  messages: ConversationMessage[];
}

export interface FirmwareBuild {
  id: string;
  userId: string;
  deviceId: string | null;
  displayLayoutId?: string | null;
  chipModel: string;
  boardType: string;
  boardId: string;
  displayModel: string;
  firmwareLanguage: string;
  wakeWord: string;
  firmwareVersion: string;
  commitHash: string;
  status: string;
  buildDurationMs: number;
  hardwareConfig: HardwareConfig;
  sourceStorageKey?: string | null;
  configStorageKey?: string | null;
  uiHeaderStorageKey?: string | null;
  zipStorageKey?: string | null;
  logStorageKey?: string | null;
  sourceCode?: string;
  configHeader?: string;
  uiHeader?: string;
  buildLog?: string;
  createdAt: string;
}

export interface SystemLog {
  id: string;
  userId?: string | null;
  deviceId?: string | null;
  agentId?: string | null;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  category: string;
  message: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export type ActiveTab =
  | 'agents'
  | 'playground'
  | 'display-designer'
  | 'voice-clone'
  | 'knowledge-base'
  | 'firmware-builder';
