import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Migrations run as the schema owner. The API connects with DATABASE_URL, a role that has no DDL
  // rights. `prisma generate` needs no database, hence the empty fallback.
  datasource: { url: process.env['MIGRATION_DATABASE_URL'] ?? '' },
});
