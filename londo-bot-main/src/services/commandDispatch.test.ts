import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { Client, Collection, Events, MessageFlags } from "discord.js";

test("the main process answers published commands while optional startup is pending and the site is disabled", { timeout: 10_000 }, async t => {
  const cwd = process.cwd();
  const temp = await mkdtemp(join(tmpdir(), "famq-dispatch-"));
  process.chdir(temp);
  t.after(async () => { process.chdir(cwd); await rm(temp, { recursive: true, force: true }); });
  // node:test runs this entrypoint test in its own process. Ignore deployment settings.
  for (const key of Object.keys(process.env)) {
    if (key !== "LONDO_ROLE_ID" && /^(LONDO_|TWITCH_|PUBLIC_SITE_URL|DISCORD_MAIN_APPLICATION_ID|DISCORD_RECRUIT_APPLICATION_ID|APPLICATION_|GUIDE_|LEADERBOARD_|TEMPORARY_VOICE_)/.test(key)) delete process.env[key];
  }
  const guildId = process.env.DISCORD_GUILD_ID!;
  Object.assign(process.env, { DISCORD_BOT_TOKEN: "fixture", WELCOME_CHANNEL_ID: "850000000000000004" });
  let pending!: () => void, resume!: () => void;
  const fetching = new Promise<void>(resolve => { pending = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const registered = new Set<string>();
  const runtime: { client?: Client } = {};
  t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected network request"); });
  t.mock.method(Client.prototype, "login", async function (this: Client<true>) {
    runtime.client = this;
    Object.assign(this, { user: { id: "850000000000000001" } });
    t.mock.method(this.guilds, "fetch", async () => ({
      id: guildId, name: "Test guild", client: this, memberCount: 0,
      members: { cache: new Collection(), fetch: async () => new Collection() },
      roles: { fetch: async () => {}, cache: new Set([process.env.FAM_ROLE_ID, process.env.MEMPHIS_ROLE_ID]) },
      commands: { fetch: async () => new Collection(), create: async ({ name }: { name: string }) => registered.add(name) },
      channels: { fetch: async () => { pending(); await gate; return null; } },
    }));
    this.emit(Events.ClientReady, this);
    return "fixture";
  });
  t.mock.method(Client.prototype, "destroy", async () => {});
  try {
    await import("../main.js");
    await fetching;
    // Wait for the independent command registration task's microtasks.
    await setImmediate();
    assert.equal(registered.size, 12);
    async function invoke(commandName: string, admin: boolean, server = guildId) {
      const responses: string[] = [];
      let deferred = false;
      const interaction = { guildId: server, commandName, options: {getInteger:()=>null,getString:()=>null}, memberPermissions: { has: () => admin },
        guild: {}, member: { guild: {}, user: { bot: false } },
        isRepliable: () => true, isChatInputCommand: () => true,
        isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
        get deferred() { return deferred; }, get replied() { return responses.length > 0; },
        async reply(p: { flags?: number; ephemeral?: boolean; content: string }) {
          assert.ok(!deferred && !responses.length);
          if (["монетка","кости"].includes(commandName)) assert.ok(!p.flags && !p.ephemeral);
          else assert.ok(p.flags === MessageFlags.Ephemeral || p.ephemeral);
          responses.push(p.content);
        },
        async deferReply(p: { flags: number }) { assert.ok(!deferred && !responses.length); assert.equal(p.flags, MessageFlags.Ephemeral); deferred = true; },
        async editReply(content: string) { assert.ok(deferred && !responses.length); responses.push(content); },
      };
      for (const handler of runtime.client!.listeners(Events.InteractionCreate)) await handler(interaction);
      return responses;
    }
    for (const name of registered) {
      for (const admin of [false, true]) {
        const result = await invoke(name, admin);
        assert.equal(result.length, 1, name);
        if (name === "монетка") assert.match(result[0], /Орёл|Решка/);
        else if (name === "кости") assert.match(result[0], /[1-6] \+ [1-6] =/);
        else if (name !== "setup-promotions" && !admin) assert.match(result[0], /администратор/i);
        else assert.doesNotMatch(result[0], /Не удалось обработать действие/);
      }
    }
    for (const customId of ["afk:apply", "afk:submit:MEMPHIS", "promo:rank"]) {
      const replies: string[] = [];
      const i = { guildId, customId, isChatInputCommand: () => false, isRepliable: () => true,
        isButton: () => customId !== "afk:submit:MEMPHIS", isModalSubmit: () => customId === "afk:submit:MEMPHIS", isStringSelectMenu: () => false,
        reply: async (p: { content: string; flags: number }) => { assert.equal(p.flags, MessageFlags.Ephemeral); replies.push(p.content); } };
      for (const handler of runtime.client!.listeners(Events.InteractionCreate)) await handler(i);
      assert.equal(replies.length, 1);
      assert.match(replies[0], /временно недоступна/);
    }
    assert.deepEqual(await invoke("setup-afk", true, "another-guild"), []);
  } finally {
    resume();
    await setImmediate();
    if (runtime.client) process.emit("SIGTERM", "SIGTERM");
    await setImmediate();
  }
});
