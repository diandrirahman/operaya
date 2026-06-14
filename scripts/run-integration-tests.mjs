import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const localDatabaseUrl =
  "postgresql://operaya_test@localhost:55432/operaya_test?schema=public";
const useDocker = !process.argv.includes("--ci");
const rootDir = fileURLToPath(new URL("..", import.meta.url));
const npmCli =
  process.env.npm_execpath ?? join(rootDir, "node_modules", "npm", "bin", "npm-cli.js");
const prismaCli = join(rootDir, "node_modules", "prisma", "build", "index.js");

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: rootDir,
      env: process.env,
      stdio: "inherit",
      shell: false,
      ...options
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

function assertTestDatabase(databaseUrl) {
  const database = new URL(databaseUrl).pathname.slice(1);
  if (!database.toLowerCase().includes("test")) {
    throw new Error(
      `Refusing to run integration tests against non-test database "${database}"`
    );
  }
}

async function waitForPostgres() {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      await run("docker", [
        "compose",
        "-f",
        "docker-compose.test.yml",
        "exec",
        "-T",
        "postgres-test",
        "pg_isready",
        "-U",
        "operaya_test",
        "-d",
        "operaya_test"
      ], { stdio: "ignore" });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error("Timed out waiting for the isolated PostgreSQL test database");
}

async function main() {
  if (useDocker) {
    process.env.DATABASE_URL = localDatabaseUrl;
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required in CI mode");
  }
  assertTestDatabase(process.env.DATABASE_URL);

  Object.assign(process.env, {
    NODE_ENV: "test",
    WEB_URL: "http://localhost:3000",
    REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    JWT_ACCESS_SECRET:
      process.env.JWT_ACCESS_SECRET ??
      "integration-access-secret-at-least-32-characters",
    JWT_REFRESH_SECRET:
      process.env.JWT_REFRESH_SECRET ??
      "integration-refresh-secret-at-least-32-characters",
    MFA_ENCRYPTION_KEY:
      process.env.MFA_ENCRYPTION_KEY ??
      "integration-mfa-encryption-key-32-chars",
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
    S3_REGION: process.env.S3_REGION ?? "us-east-1",
    S3_BUCKET: process.env.S3_BUCKET ?? "operaya-test",
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "operaya-test",
    S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "operaya-test-secret",
    CLAMAV_REQUIRED: "false"
  });

  try {
    if (useDocker) {
      await run("docker", [
        "compose",
        "-f",
        "docker-compose.test.yml",
        "up",
        "-d",
        "--wait"
      ]);
      await waitForPostgres();
    }
    await run(process.execPath, [
      prismaCli,
      "migrate",
      "deploy",
      "--schema",
      "apps/api/prisma/schema.prisma"
    ]);
    await run(process.execPath, [
      npmCli,
      "run",
      "test:integration:jest",
      "--workspace",
      "@operaya/api"
    ]);
  } finally {
    if (useDocker) {
      await run("docker", [
        "compose",
        "-f",
        "docker-compose.test.yml",
        "down",
        "-v",
        "--remove-orphans"
      ]).catch(() => undefined);
    }
  }
}

await main();
