import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = dirname(fileURLToPath(import.meta.url));
const site = join(root, "londo-site-main");
const bot = join(root, "londo-bot-main");
const siteRequire = createRequire(join(site, "package.json"));
const botRequire = createRequire(join(bot, "package.json"));
const development = process.argv.includes("--dev");
const env = { ...process.env };
const files = [env.LONDO_ENV_FILE, join(root, ".env"), join(site, ".env.local"), join(bot, ".testingenv")];
for (const file of files.filter(Boolean)) {
  const path = resolve(root, file);
  if (!existsSync(path)) continue;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
    env[key] ??= value;
  }
}
env.NODE_ENV = development ? "development" : "production";
env.PORT ||= "3000";
env.LONDO_BOT_INTERNAL_PORT ||= "3101";
env.LONDO_BOT_HOST ||= "127.0.0.1";
env.LONDO_BOT_INTERNAL_URL ||= `http://127.0.0.1:${env.LONDO_BOT_INTERNAL_PORT}`;
env.LONDO_SITE_URL ||= `http://127.0.0.1:${env.PORT}`;

const schema = join(site, "prisma", "schema.prisma");
const prismaCli = join(dirname(siteRequire.resolve("prisma/package.json")), siteRequire("prisma/package.json").bin.prisma);
const standalone = !development && existsSync(join(site, "server.js"));
const nextCli = standalone ? null : siteRequire.resolve("next/dist/bin/next");
function run(cwd, args) {
  const result = spawnSync(process.execPath, args, { cwd, env, stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (!env.DATABASE_URL) {
  console.error("Укажите DATABASE_URL в .env или запустите локальный комплект через docker compose up --build.");
  process.exit(1);
}
if (!standalone && (development || !existsSync(join(site, ".next", "BUILD_ID")))) {
  run(root, [prismaCli, "generate", "--schema", schema]);
  if (!development) run(site, [nextCli, "build"]);
}
run(root, [prismaCli, "migrate", "deploy", "--schema", schema]);
run(root, [join(site, "scripts", "seed-defaults.mjs")]);

const children = new Set();
let stopping = false;
let botRetry = null;
let botDelay = 2_000;
function stop(code) {
  if (stopping) return;
  stopping = true;
  clearTimeout(botRetry);
  process.exitCode = code;
  for (const child of children) child.kill("SIGTERM");
  const timeout = setTimeout(() => { for (const child of children) child.kill("SIGKILL"); }, 5000);
  timeout.unref();
}
function start(cwd, args, onClose = stop) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: "inherit" });
  children.add(child);
  child.once("error", error => console.error(error.message));
  child.once("close", (code, signal) => {
    children.delete(child);
    if (!stopping) onClose(code ?? 1, signal);
  });
}
function startBot() {
  const started = Date.now();
  function retry(code, signal) {
    if (Date.now() - started >= 60_000) botDelay = 2_000;
    console.warn(`[FamQ] Бот завершился (${signal ?? code}). Повторный запуск через ${botDelay / 1000} с.`);
    botRetry = setTimeout(startBot, botDelay);
    botDelay = Math.min(60_000, botDelay * 2);
  }
  try {
    start(bot, [botRequire.resolve("tsx/cli"), ...(development ? ["watch"] : []), "src/main.ts"], retry);
  } catch (error) {
    console.error(error.message);
    retry(1);
  }
}
process.once("SIGINT", () => stop(0));
process.once("SIGTERM", () => stop(0));
const host = env.LONDO_SITE_HOST || "127.0.0.1";
if (standalone) {
  env.HOSTNAME = host;
  start(site, [join(site, "server.js")]);
} else {
  start(site, [nextCli, development ? "dev" : "start", "-H", host, "-p", env.PORT]);
}
if (env.DISCORD_BOT_TOKEN && !process.argv.includes("--site-only")) {
  startBot();
} else {
  console.info("[FamQ] Сайт запущен отдельно. Для операций с сервером Discord нужен настроенный бот.");
}
