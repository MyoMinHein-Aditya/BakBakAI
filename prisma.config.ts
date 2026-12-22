import { defineConfig } from "prisma/config";

const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL || undefined;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
