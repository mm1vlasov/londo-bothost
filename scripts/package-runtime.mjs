// Next traces the files used by the web server. Prisma's CLI and the separate
// Discord process also need their runtime dependencies, pinned by the same lock.
import { readFileSync, writeFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const destination = process.argv[2];
if (!destination || !process.env.FAMQ_CONTAINER_BUILD) throw Error("Run inside the Docker build.");
const site = "londo-site-main";
const copy = (src, dest) => cpSync(src, join(destination, dest), { recursive: true, verbatimSymlinks: true });
mkdirSync(destination, { recursive: true });

copy(join(site, ".next/standalone"), ".");
copy(join(site, ".next/static"), join(site, ".next/static"));
for (const directory of ["prisma", "public", "scripts"]) copy(join(site, directory), join(site, directory));
copy("main.mjs", "main.mjs");
for (const directory of ["src", "assets", "data", "package.json", "tsconfig.json"]) {
  copy(join("londo-bot-main", directory), join("londo-bot-main", directory));
}
copy("node_modules/.prisma", "node_modules/.prisma");

const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
const { overrides } = JSON.parse(readFileSync("package.json", "utf8"));
const deps = ["prisma", "@prisma/client", "discord.js", "tsx", "dotenv"];
const dependencies = Object.fromEntries(deps.map(name => [name, packages["node_modules/" + name].version]));
writeFileSync("package.json", JSON.stringify({ name: "famq-runtime", private: true, dependencies, overrides }));
execFileSync("npm", ["prune", "--omit=dev", "--ignore-scripts", "--no-fund", "--no-audit"], { stdio: "inherit" });
rmSync("node_modules/.cache", { recursive: true, force: true });
// Keep the traced Next server and add the independent bot and migration tooling.
copy("node_modules", "node_modules");
console.log("Packaged web server, Discord bot and database migrations in", resolve(destination));
