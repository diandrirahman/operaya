import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const databaseUrl =
  "postgresql://operaya_test@localhost:55432/operaya_test?schema=public";
const npmCli =
  process.env.npm_execpath ??
  join(rootDir, "node_modules", "npm", "bin", "npm-cli.js");
const prismaCli = join(rootDir, "node_modules", "prisma", "build", "index.js");

for (const line of readFileSync(join(rootDir, ".env"), "utf8").split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const separator = trimmed.indexOf("=");
  if (separator < 1) continue;
  const key = trimmed.slice(0, separator);
  process.env[key] ??= trimmed.slice(separator + 1);
}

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

async function waitForPostgres() {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      await run(
        "docker",
        [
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
        ],
        { stdio: "ignore" }
      );
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error("Timed out waiting for the smoke PostgreSQL database");
}

async function main() {
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    WEB_URL: "http://localhost:3000",
    REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    JWT_ACCESS_SECRET:
      process.env.JWT_ACCESS_SECRET ??
      "smoke-access-secret-at-least-32-characters",
    JWT_REFRESH_SECRET:
      process.env.JWT_REFRESH_SECRET ??
      "smoke-refresh-secret-at-least-32-characters",
    MFA_ENCRYPTION_KEY:
      process.env.MFA_ENCRYPTION_KEY ??
      "smoke-mfa-encryption-key-at-least-32-chars",
    SMTP_HOST: process.env.SMTP_HOST ?? "localhost",
    SMTP_PORT: process.env.SMTP_PORT ?? "1025",
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
    S3_REGION: process.env.S3_REGION ?? "us-east-1",
    S3_BUCKET: process.env.S3_BUCKET ?? "operaya-documents",
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? "operaya",
    S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? "operaya-local-secret",
    CLAMAV_HOST: process.env.CLAMAV_HOST ?? "localhost",
    CLAMAV_PORT: process.env.CLAMAV_PORT ?? "3310",
    CLAMAV_REQUIRED: "true",
    NODE_OPTIONS: [
      process.env.NODE_OPTIONS,
      "--experimental-vm-modules"
    ].filter(Boolean).join(" ")
  });

  try {
    await run("docker", [
      "compose",
      "-f",
      "docker-compose.test.yml",
      "up",
      "-d",
      "--wait"
    ]);
    await waitForPostgres();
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
      "test:smoke:jest",
      "--workspace",
      "@operaya/api"
    ]);
  } finally {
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

await main();
