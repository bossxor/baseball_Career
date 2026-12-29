import { defineConfig } from 'drizzle-kit';
import { requireSchemaMigration } from './src/connection-policy.js';

// Offline generation does not need or load credentials. Applying migrations
// requires the same explicit opt-in and target guard as the bootstrap script.
const migration = process.env.PLAYBALL_SCHEMA_APPLY === '1' ? requireSchemaMigration() : null;
export default defineConfig({
  schema: './src/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  ...(migration ? { dbCredentials: { url: migration.drizzleUrl } } : {}),
});
