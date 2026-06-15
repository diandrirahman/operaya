import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const rootDir = fileURLToPath(new URL("..", import.meta.url));

for (const line of readFileSync(join(rootDir, ".env"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const separator = trimmed.indexOf("=");
  if (separator < 1) continue;
  const key = trimmed.slice(0, separator);
  process.env[key] ??= trimmed.slice(separator + 1);
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

const databaseUrl = new URL(process.env.DATABASE_URL);
const databaseName = databaseUrl.pathname.slice(1).toLowerCase();
if (
  databaseName.includes("test") ||
  databaseName.includes("prod") ||
  process.env.NODE_ENV === "production"
) {
  throw new Error(
    `Refusing development verification for database "${databaseName}"`
  );
}

const migrationsDir = join(rootDir, "apps", "api", "prisma", "migrations");
const localMigrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const prisma = new PrismaClient();

try {
  const appliedMigrations = await prisma.$queryRaw`
    SELECT migration_name AS "migrationName"
    FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    ORDER BY migration_name
  `;
  const failedMigrations = await prisma.$queryRaw`
    SELECT migration_name AS "migrationName"
    FROM "_prisma_migrations"
    WHERE finished_at IS NULL AND rolled_back_at IS NULL
    ORDER BY migration_name
  `;
  const mfaColumn = await prisma.$queryRaw`
    SELECT column_name AS "columnName"
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'User'
      AND column_name = 'mfaLastUsedStep'
  `;

  const appliedNames = appliedMigrations.map((row) => row.migrationName);
  if (failedMigrations.length > 0) {
    throw new Error(
      `Unfinished migrations: ${failedMigrations
        .map((row) => row.migrationName)
        .join(", ")}`
    );
  }
  if (JSON.stringify(appliedNames) !== JSON.stringify(localMigrations)) {
    throw new Error(
      `Migration mismatch: local=${localMigrations.length}, applied=${appliedNames.length}`
    );
  }
  if (mfaColumn.length !== 1) {
    throw new Error('Required column "User.mfaLastUsedStep" is missing');
  }

  const [tenants, users, workItems] = await Promise.all([
    prisma.tenant.count(),
    prisma.user.count(),
    prisma.workItem.count()
  ]);

  console.log(
    JSON.stringify(
      {
        database: databaseName,
        host: databaseUrl.hostname,
        migrations: appliedNames.length,
        schemaChecks: ["User.mfaLastUsedStep"],
        records: { tenants, users, workItems },
        mode: "read-only"
      },
      null,
      2
    )
  );
} finally {
  await prisma.$disconnect();
}
