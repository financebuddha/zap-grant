import { defineConfig } from 'drizzle-kit';

// Dev-time only: drives `npm run db:generate` (drizzle-kit generate), which
// diffs src/adapters/pg-schema.ts against migrations/ and writes a new SQL
// migration file when they diverge. Not used at runtime — the library never
// runs drizzle-kit or drizzle-orm itself; see src/adapters/pg-schema.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/adapters/pg-schema.ts',
  out: './migrations',
});
