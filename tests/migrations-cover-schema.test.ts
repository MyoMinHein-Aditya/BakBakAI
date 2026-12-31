import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = join(process.cwd(), "prisma", "migrations");
const sql = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readFileSync(join(migrationsDir, entry.name, "migration.sql"), "utf8"))
  .join("\n");
const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");

describe("migrations", () => {
  it("create every table the schema maps to", () => {
    const missing = [...schema.matchAll(/@@map\("([^"]+)"\)/g)]
      .map((match) => match[1])
      .filter((table) => !new RegExp(`CREATE TABLE (IF NOT EXISTS )?"${table}"`).test(sql));
    expect(missing).toEqual([]);
  });
});
