import test from "node:test";
import assert from "node:assert/strict";
import { ApplicationCommandType, Collection, type Guild, type Interaction } from "discord.js";
import { handleRecruitEntry, recruitSettings, registerRecruitEntry } from "./recruitEntry.js";
import { verifyMainIdentity } from "./botIdentity.js";

const main = "850000000000000001", recruit = "850000000000000002", guildId = "850000000000000003";
const env = { DISCORD_MAIN_APPLICATION_ID: main, DISCORD_RECRUIT_APPLICATION_ID: recruit, DISCORD_GUILD_ID: guildId, PUBLIC_SITE_URL: "https://famq.example/old" };
const settings = recruitSettings(env);

test("main and recruitment accounts must be distinct, and legacy single-bot mode requires no lookup", async () => {
  await verifyMainIdentity("test", {}, async () => assert.fail("unexpected lookup"));
  await verifyMainIdentity("test", env, async () => ({ id: main }));
  await assert.rejects(verifyMainIdentity("test", env, async () => ({ id: recruit })));
  for (const change of [{ DISCORD_MAIN_APPLICATION_ID: recruit }, { DISCORD_MAIN_APPLICATION_ID: "" }, { DISCORD_RECRUIT_APPLICATION_ID: "x" }]) {
    assert.throws(() => recruitSettings({ ...env, ...change }));
    await assert.rejects(verifyMainIdentity("test", { ...env, ...change }, async () => assert.fail("invalid configuration cannot make API calls")));
  }
  assert.throws(() => recruitSettings({ ...env, PUBLIC_SITE_URL: "http://localhost:3000" }));
});
test("recruit registration adds only its guild command once, preserves other commands and detects collisions", async () => {
  const commands = new Collection<string, { type: number; name: string; description: string; options: unknown[] }>();
  commands.set("old", { type: 1, name: "status", description: "old", options: [] });
  let creates = 0;
  const guild = { id: guildId, client: { user: { id: recruit } }, commands: {
    fetch: async () => commands, create: async (cmd: { type: number; name: string; description: string }) => {
      creates++; commands.set("new", { ...cmd, options: [] });
    },
  } } as unknown as Guild;
  for (const bad of [{ ...settings, guild: main }, { ...settings, app: main }]) await assert.rejects(registerRecruitEntry(guild, bad));
  await registerRecruitEntry(guild, settings);
  await registerRecruitEntry(guild, settings);
  assert.equal(creates, 1);
  assert.equal(commands.get("new")?.type, ApplicationCommandType.ChatInput);
  assert.equal(commands.get("old")?.description, "old");
  commands.get("new")!.options.push({ name: "external" });
  await assert.rejects(registerRecruitEntry(guild, settings), /занято/);
  assert.equal(creates, 1);
});
test("only the matching recruit command can reply, privately linking to the shared intake", async () => {
  const replies: { flags: number; components: { toJSON(): { components: { url?: string }[] } }[] }[] = [];
  const input = { applicationId: recruit, guildId, commandName: "famq-apply", isChatInputCommand: () => true,
    reply: async (payload: typeof replies[number]) => { replies.push(payload); } };
  for (const change of [{ guildId: null }, { guildId: main }, { applicationId: main }, { commandName: "setup-leaderboard" }, { isChatInputCommand: () => false }]) {
    assert.equal(await handleRecruitEntry({ ...input, ...change } as unknown as Interaction, settings), false);
  }
  assert.equal(await handleRecruitEntry(input as unknown as Interaction, settings), true);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, 64);
  assert.equal(replies[0].components[0].toJSON().components[0].url, "https://famq.example/apply");
});
