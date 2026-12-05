import { desc, eq } from 'drizzle-orm';
import { getDb, isDbConfigured } from '../db/index.ts';
import { systemLogs } from '../db/schema.ts';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
export type LogCategory =
  | 'AUTH'
  | 'DEVICE_JWT'
  | 'STT'
  | 'LLM'
  | 'TTS'
  | 'MCP'
  | 'IOT'
  | 'KB'
  | 'FIRMWARE'
  | 'SYSTEM';

export interface LogEntry {
  id: string;
  userId?: string | null;
  deviceId?: string | null;
  agentId?: string | null;
  level: LogLevel;
  category: LogCategory;
  message: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

type LogListener = (entry: LogEntry) => void;
const listeners = new Set<LogListener>();

export function subscribeLogs(listener: LogListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function writeSystemLog(params: {
  userId?: string | null;
  deviceId?: string | null;
  agentId?: string | null;
  level?: LogLevel;
  category: LogCategory;
  message: string;
  metadata?: Record<string, unknown> | null;
}): Promise<void> {
  const level = params.level || 'INFO';
  const entry: LogEntry = {
    id: crypto.randomUUID(),
    userId: params.userId ?? null,
    deviceId: params.deviceId ?? null,
    agentId: params.agentId ?? null,
    level,
    category: params.category,
    message: params.message,
    metadata: params.metadata ?? null,
    createdAt: new Date().toISOString(),
  };

  for (const listener of listeners) {
    try {
      listener(entry);
    } catch {
      // ignore closed listeners
    }
  }

  if (!isDbConfigured()) return;

  try {
    const db = getDb();
    await db.insert(systemLogs).values({
      userId: params.userId ?? null,
      deviceId: params.deviceId ?? null,
      agentId: params.agentId ?? null,
      level,
      category: params.category,
      message: params.message,
      metadata: params.metadata ?? null,
    });
  } catch (err) {
    console.error('[SystemLog Write Error]', err instanceof Error ? err.message : err);
  }
}

export async function querySystemLogs(userId: string, limit = 100) {
  const db = getDb();
  return db
    .select()
    .from(systemLogs)
    .where(eq(systemLogs.userId, userId))
    .orderBy(desc(systemLogs.createdAt))
    .limit(Math.min(limit, 500));
}
