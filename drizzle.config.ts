import { defineConfig } from 'drizzle-kit';

const host = process.env.DB_HOST?.trim() || 'localhost';
const port = Number(process.env.DB_PORT || 5432);
const database = process.env.DB_NAME?.trim() || 'postgres';
const user = process.env.DB_USER?.trim() || 'postgres';
const password = process.env.DB_PASSWORD || '';
const ssl = process.env.DB_SSL !== 'false';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['dialogmachine'],
  dbCredentials: process.env.DATABASE_URL?.trim()
    ? { url: process.env.DATABASE_URL.trim() }
    : {
        host,
        port,
        database,
        user,
        password,
        ssl: ssl ? { rejectUnauthorized: false } : false,
      },
});
