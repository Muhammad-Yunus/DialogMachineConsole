import pg from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

const { Pool } = pg;

let pool: pg.Pool | null = null;
let dbInstance: NodePgDatabase<typeof schema> | null = null;
let initialized = false;
let initError: string | null = null;

export interface DbConnectionParams {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
}

export function getDbConfigParams(): DbConnectionParams | null {
  const host = (process.env.DB_HOST || process.env.PGHOST)?.trim();
  const user = (process.env.DB_USER || process.env.PGUSER)?.trim();
  const password = process.env.DB_PASSWORD ?? process.env.PGPASSWORD;
  const database = (process.env.DB_NAME || process.env.PGDATABASE)?.trim() || 'postgres';
  const port = Number((process.env.DB_PORT || process.env.PGPORT)?.trim() || 5432);
  const ssl = process.env.DB_SSL
    ? process.env.DB_SSL !== 'false'
    : !(host === 'localhost' || host === '127.0.0.1');

  if (host && user && password) {
    return { host, port, database, user, password, ssl };
  }
  return null;
}

export function isDbConfigured(): boolean {
  return Boolean(getDbConfigParams() || process.env.DATABASE_URL?.trim());
}

export function getPool(): pg.Pool {
  if (pool) return pool;

  const params = getDbConfigParams();
  const fallbackUrl = process.env.DATABASE_URL?.trim();

  if (!params && !fallbackUrl) {
    throw new Error('DB_HOST, DB_NAME, DB_PORT, DB_USER, and DB_PASSWORD are not configured.');
  }

  pool = params
    ? new Pool({
        host: params.host,
        port: params.port,
        database: params.database,
        user: params.user,
        password: params.password,
        ssl: params.ssl ? { rejectUnauthorized: false } : undefined,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      })
    : new Pool({
        connectionString: fallbackUrl,
        ssl:
          fallbackUrl!.includes('localhost') || fallbackUrl!.includes('127.0.0.1')
            ? undefined
            : { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000,
      });

  pool.on('error', (err) => {
    console.error('[DialogMachine DB Pool Error]', err.message);
  });

  return pool;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export function getDbInitStatus(): { ready: boolean; configured: boolean; error: string | null } {
  return {
    ready: initialized,
    configured: isDbConfigured(),
    error: initError,
  };
}

export async function ensureDatabaseReady(): Promise<boolean> {
  if (initialized) return true;
  if (!isDbConfigured()) {
    initError = 'DB_HOST, DB_PORT, DB_NAME, DB_USER, and DB_PASSWORD are not configured.';
    return false;
  }

  try {
    const p = getPool();
    await p.query(`CREATE SCHEMA IF NOT EXISTS dialogmachine;`);

    await p.query(`
      CREATE TABLE IF NOT EXISTS dialogmachine.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text NOT NULL UNIQUE,
        name text NOT NULL,
        password_hash text NOT NULL,
        role text NOT NULL DEFAULT 'admin',
        language text NOT NULL DEFAULT 'en',
        theme text NOT NULL DEFAULT 'light',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.knowledge_bases (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        name text NOT NULL,
        description text NOT NULL DEFAULT '',
        enabled boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.kb_documents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        knowledge_base_id uuid NOT NULL REFERENCES dialogmachine.knowledge_bases(id) ON DELETE CASCADE,
        name text NOT NULL,
        file_size integer NOT NULL DEFAULT 0,
        mime_type text NOT NULL DEFAULT 'text/plain',
        storage_key text,
        parsing_status text NOT NULL DEFAULT 'Parsed',
        chunk_count integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.kb_chunks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id uuid NOT NULL REFERENCES dialogmachine.kb_documents(id) ON DELETE CASCADE,
        knowledge_base_id uuid NOT NULL REFERENCES dialogmachine.knowledge_bases(id) ON DELETE CASCADE,
        chunk_index integer NOT NULL,
        content text NOT NULL,
        embedding jsonb,
        token_count integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.cloned_voices (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        name text NOT NULL,
        language text NOT NULL DEFAULT 'Indonesian',
        gender text NOT NULL DEFAULT 'Male',
        base_voice text NOT NULL DEFAULT 'Charon',
        style_prompt text NOT NULL,
        sample_mime_type text,
        sample_storage_key text,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.custom_llm_providers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        name text NOT NULL,
        base_url text NOT NULL,
        model_id text NOT NULL,
        api_key_enc text,
        api_key_hint text,
        extra_headers_enc text,
        temperature integer NOT NULL DEFAULT 70,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.agents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        name text NOT NULL,
        avatar_color text NOT NULL DEFAULT 'blue',
        language text NOT NULL DEFAULT 'Indonesian',
        voice_id text NOT NULL DEFAULT 'id-male',
        voice_name text NOT NULL DEFAULT 'Suara Laki-laki Indonesia (Male)',
        role_intro text NOT NULL DEFAULT '',
        customize_role boolean NOT NULL DEFAULT true,
        recognition_speed integer NOT NULL DEFAULT 50,
        reply_speed integer NOT NULL DEFAULT 50,
        reply_pitch integer NOT NULL DEFAULT 50,
        llm_model text NOT NULL DEFAULT 'gemini-4-hydrogen',
        stt_model text NOT NULL DEFAULT 'gemini-3.5-transcribe',
        tts_model text NOT NULL DEFAULT 'gemini-3.8-flash-lite-tts',
        minor_mode boolean NOT NULL DEFAULT false,
        memory_enabled boolean NOT NULL DEFAULT true,
        official_services jsonb NOT NULL DEFAULT '{"weather":true,"music":true,"knowledgeBase":true,"webSearch":false,"iotControl":true}'::jsonb,
        knowledge_base_id uuid REFERENCES dialogmachine.knowledge_bases(id) ON DELETE SET NULL,
        mcp_token text NOT NULL,
        mcp_external_url text,
        mcp_config jsonb NOT NULL DEFAULT '{"transport":"streamable-http","authType":"none","apiKeyHeader":"X-API-Key","timeoutMs":8000}'::jsonb,
        mcp_status text NOT NULL DEFAULT 'Not Connected',
        last_conversation_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.agent_memories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        agent_id uuid NOT NULL REFERENCES dialogmachine.agents(id) ON DELETE CASCADE,
        memory_key text NOT NULL,
        content text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.agent_speakers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        agent_id uuid NOT NULL REFERENCES dialogmachine.agents(id) ON DELETE CASCADE,
        cloned_voice_id uuid REFERENCES dialogmachine.cloned_voices(id) ON DELETE SET NULL,
        name text NOT NULL,
        description text NOT NULL DEFAULT '',
        sample_mime_type text,
        sample_storage_key text,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.display_layouts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        name text NOT NULL,
        display_model text NOT NULL DEFAULT 'ST7735_128x128',
        width integer NOT NULL DEFAULT 128,
        height integer NOT NULL DEFAULT 128,
        spec jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.devices (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        agent_id uuid REFERENCES dialogmachine.agents(id) ON DELETE SET NULL,
        display_layout_id uuid REFERENCES dialogmachine.display_layouts(id) ON DELETE SET NULL,
        name text NOT NULL,
        board_type text NOT NULL DEFAULT 'esp32s3-breadboard',
        chip_model text NOT NULL DEFAULT 'ESP32-S3',
        mac_address text NOT NULL UNIQUE,
        firmware_version text NOT NULL DEFAULT '2.6.0',
        access_agreement text NOT NULL DEFAULT 'JWT Secured',
        ota_enabled boolean NOT NULL DEFAULT true,
        device_token_jti text NOT NULL,
        device_token_hash text NOT NULL,
        hardware_config jsonb NOT NULL,
        iot_state jsonb NOT NULL DEFAULT '{}'::jsonb,
        status text NOT NULL DEFAULT 'offline',
        last_seen_at timestamptz,
        last_conversation_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.conversations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        agent_id uuid NOT NULL REFERENCES dialogmachine.agents(id) ON DELETE CASCADE,
        device_id uuid REFERENCES dialogmachine.devices(id) ON DELETE SET NULL,
        title text NOT NULL,
        model_used text NOT NULL DEFAULT 'gemini-4-hydrogen',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id uuid NOT NULL REFERENCES dialogmachine.conversations(id) ON DELETE CASCADE,
        role text NOT NULL,
        content text NOT NULL,
        audio_transcript text,
        tool_calls jsonb,
        latency_ms integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.firmware_builds (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES dialogmachine.users(id) ON DELETE CASCADE,
        device_id uuid REFERENCES dialogmachine.devices(id) ON DELETE SET NULL,
        chip_model text NOT NULL DEFAULT 'ESP32-S3',
        board_type text NOT NULL,
        board_id text NOT NULL,
        display_model text NOT NULL,
        firmware_language text NOT NULL,
        wake_word text NOT NULL,
        firmware_version text NOT NULL DEFAULT '2.6.0',
        commit_hash text NOT NULL,
        status text NOT NULL DEFAULT 'Completed',
        build_duration_ms integer NOT NULL DEFAULT 0,
        hardware_config jsonb NOT NULL,
        source_storage_key text,
        config_storage_key text,
        zip_storage_key text,
        log_storage_key text,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS dialogmachine.system_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid,
        device_id uuid,
        agent_id uuid,
        level text NOT NULL DEFAULT 'INFO',
        category text NOT NULL,
        message text NOT NULL,
        metadata jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      ALTER TABLE dialogmachine.kb_documents ADD COLUMN IF NOT EXISTS storage_key text;
      ALTER TABLE dialogmachine.cloned_voices ADD COLUMN IF NOT EXISTS sample_storage_key text;
      ALTER TABLE dialogmachine.cloned_voices DROP COLUMN IF EXISTS sample_audio_base64;
      ALTER TABLE dialogmachine.agent_speakers ADD COLUMN IF NOT EXISTS sample_storage_key text;
      ALTER TABLE dialogmachine.agent_speakers DROP COLUMN IF EXISTS sample_audio_base64;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS source_storage_key text;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS config_storage_key text;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS ui_header_storage_key text;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS zip_storage_key text;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS log_storage_key text;
      ALTER TABLE dialogmachine.firmware_builds ADD COLUMN IF NOT EXISTS display_layout_id uuid REFERENCES dialogmachine.display_layouts(id) ON DELETE SET NULL;
      ALTER TABLE dialogmachine.firmware_builds DROP COLUMN IF EXISTS source_code;
      ALTER TABLE dialogmachine.firmware_builds DROP COLUMN IF EXISTS config_header;
      ALTER TABLE dialogmachine.firmware_builds DROP COLUMN IF EXISTS build_log;
      ALTER TABLE dialogmachine.agents ADD COLUMN IF NOT EXISTS mcp_config jsonb NOT NULL DEFAULT '{"transport":"streamable-http","authType":"none","apiKeyHeader":"X-API-Key","timeoutMs":8000}'::jsonb;
      ALTER TABLE dialogmachine.agent_speakers ADD COLUMN IF NOT EXISTS cloned_voice_id uuid REFERENCES dialogmachine.cloned_voices(id) ON DELETE SET NULL;
      ALTER TABLE dialogmachine.devices ADD COLUMN IF NOT EXISTS display_layout_id uuid REFERENCES dialogmachine.display_layouts(id) ON DELETE SET NULL;
    `);

    initialized = true;
    initError = null;
    return true;
  } catch (err: unknown) {
    initError = err instanceof Error ? err.message : String(err);
    console.error('[DialogMachine DB Init Error]', initError);
    return false;
  }
}
