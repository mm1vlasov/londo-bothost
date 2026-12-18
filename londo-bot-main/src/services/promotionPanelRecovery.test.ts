import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelType, Collection, ContainerBuilder, TextDisplayBuilder, type Guild, type Interaction } from "discord.js";
import { LEADERBOARD_FOOTER } from "./leaderboardMessage.js";
import { PromotionsManager, promotionPanel } from "./promotions.js";

async function stand(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "famq-promotions-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const settings = { family: "MEMPHIS" as const, title: "Ранги", description: "Подача заявок", isEnabled: true,
    discordChannelId: "current", publishedChannelId: null as string | null, discordMessageId: null as string | null };
  const panel = () => promotionPanel(settings, "https://famq.example/promotions/apply");
  const writes: string[] = [], deletes: string[] = [], pages: string[] = [];
  let sends = 0, loseSend = false, loseCommit = false, siteDown = false, readable = true;
  function message(id: string, components: unknown[], footer?: string, author = "bot") {
    return { id, author: { id: author }, components, createdTimestamp: Date.now(),
      embeds: footer ? [{ footer: { text: footer } }] : [],
      async edit(p: ReturnType<typeof panel>) { writes.push(id); this.components = p.components; return this; },
      async delete() { deletes.push(id); },
    };
  }
  function channel(id: string) {
    const history: ReturnType<typeof message>[] = [];
    return { id, type: ChannelType.GuildText, history, permissionsFor: () => ({ has: () => readable }),
      messages: { async fetch(input: string | { message?: string; before?: string }) {
        const key = typeof input === "string" ? input : input.message;
        if (key) {
          const found = history.find(m => m.id === key);
          if (!found) throw Object.assign(Error("Unknown Message"), { code: 10008 });
          return found;
        }
        const before = typeof input !== "string" && input.before;
        const offset = before ? history.findIndex(m => m.id === before) + 1 : 0;
        pages.push(id + "/" + offset);
        return new Collection((readable ? history.slice(offset, offset + 100) : []).map(m => [m.id, m]));
      } },
      async send(p: ReturnType<typeof panel>) {
        const m = message("sent-" + ++sends, p.components);
        history.unshift(m);
        if (loseSend) { loseSend = false; throw Error("lost Discord receipt"); }
        return m;
      },
    };
  }
  const current = channel("current"), old = channel("old");
  const guild = { id: "guild", client: { user: { id: "bot" } }, channels: { fetch: async (id: string) => id === old.id ? old : current } } as unknown as Guild;
  class Manager extends PromotionsManager {
    override async request<T>(body: { operation: string; messageId?: string; channelId?: string }): Promise<T> {
      if (body.operation === "PANEL") {
        if (siteDown) throw Error("write unavailable");
        settings.discordMessageId = body.messageId!;
        settings.publishedChannelId = body.channelId!;
        if (loseCommit) { loseCommit = false; throw Error("lost site receipt"); }
        return { ok: true } as T;
      }
      return { ranks: [], queue: [], settings: [{ ...settings }] } as T;
    }
  }
  const manager = (siteUrl = "https://famq.example") => new Manager(guild, { siteUrl, apiSecret: "fixture" }, { memphis: "memphis", fam: "fam" },
    { port: 3101, callCategoryId: null, applicationChannelId: null, acceptRoleIds: { MEMPHIS: [] }, staffRoleIds: { MEMPHIS: [] } }, join(dir, "panels.json"));
  return { manager, panel, current, old, message, settings, writes, deletes, pages, stateFile: join(dir, "panels.json"), sends: () => sends,
    loseSend: () => { loseSend = true; }, loseCommit: () => { loseCommit = true; }, siteDown: (v: boolean) => { siteDown = v; }, readable: (v: boolean) => { readable = v; } };
}

test("setup-promotions recovers a closed panel below 240 posts and replies to both admins", async t => {
  const f = await stand(t);
  f.settings.isEnabled = false;
  const board = f.message("board", [], LEADERBOARD_FOOTER);
  const own = f.message("panel", f.panel().components);
  f.current.history.push(board, f.message("other-app", f.panel().components, undefined, "recruit"),
    ...Array.from({ length: 240 }, (_, i) => f.message(String(i), [], undefined, "member")), own);
  const manager = f.manager();
  async function run() {
    const calls: string[] = [];
    const interaction = { isChatInputCommand: () => true, commandName: "setup-promotions", memberPermissions: { has: () => true },
      deferReply: async (p: { flags: number }) => { assert.equal(p.flags, 64); calls.push("ack"); }, editReply: async (s: string) => { calls.push(s); } };
    await manager.handleInteraction(interaction as unknown as Interaction);
    assert.deepEqual(calls, ["ack", "Панель повышений обновлена."]);
  }
  await Promise.all([run(), run()]);
  assert.equal(f.settings.discordMessageId, own.id);
  assert.deepEqual(f.writes, ["panel", "panel"]);
  assert.deepEqual(f.pages, ["current/0", "current/100", "current/200"]);
  assert.deepEqual(f.deletes, []); assert.equal(f.sends(), 0);
});

test("a stale guide ID cannot be overwritten or deleted when a promotion panel moves", async t => {
  const f = await stand(t);
  const guide = f.message("guide", [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent("# Путеводитель"))]);
  const legacy = f.message("legacy", [new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent("-# promotion-panel:MEMPHIS"))]);
  f.current.history.push(guide, legacy);
  Object.assign(f.settings, { discordMessageId: guide.id, publishedChannelId: f.current.id });
  await f.manager().refresh();
  assert.deepEqual(f.writes, [legacy.id]);
  f.old.history.push(guide);
  Object.assign(f.settings, { discordMessageId: guide.id, publishedChannelId: f.old.id });
  await f.manager().refresh();
  assert.deepEqual(f.deletes, []);
  assert.equal(f.sends(), 0);
});

test("hidden history, lost Discord and site receipts recover one confirmed promotion post", async t => {
  const f = await stand(t);
  f.readable(false);
  await assert.rejects(f.manager().refresh());
  assert.equal(f.sends(), 0);
  f.readable(true);
  f.loseSend();
  await assert.rejects(f.manager().refresh(), /lost Discord/);
  f.siteDown(true);
  await assert.rejects(f.manager().refresh(), /write unavailable/);
  f.siteDown(false);
  f.loseCommit();
  await f.manager().refresh();
  assert.equal(f.settings.discordMessageId, "sent-1");
  assert.equal(f.sends(), 1); assert.deepEqual(f.deletes, []);
});

test("a site write outage preserves a newly delivered promotion post for the next command", async t => {
  const f = await stand(t);
  f.siteDown(true);
  await assert.rejects(f.manager().refresh(), /write unavailable/);
  assert.deepEqual(f.deletes, []);
  f.siteDown(false);
  await f.manager().refresh();
  assert.equal(f.settings.discordMessageId, "sent-1"); assert.equal(f.sends(), 1);
});

test("a public promotion panel and its legacy buttons use the participant-facing address", async t => {
  const f = await stand(t);
  const previous = process.env.PUBLIC_SITE_URL;
  t.after(() => { if (previous === undefined) delete process.env.PUBLIC_SITE_URL; else process.env.PUBLIC_SITE_URL = previous; });
  const manager = f.manager("http://127.0.0.1:3000");
  process.env.PUBLIC_SITE_URL = "https://public.example/old-route";
  await manager.refresh();
  const panel = f.current.history[0];
  assert.match(JSON.stringify(panel.components), /https:\/\/public\.example\/promotions\/apply/);
  const replies: string[] = [];
  const button = { customId: "promo:rank", isChatInputCommand: () => false, isRepliable: () => true,
    reply: async (p: { content: string }) => { replies.push(p.content); } } as unknown as Interaction;
  await manager.handleInteraction(button);
  assert.match(replies[0], /https:\/\/public\.example\/promotions\/apply/);
  process.env.PUBLIC_SITE_URL = "http://site:3000";
  await assert.rejects(manager.refresh(), /PUBLIC_SITE_URL/);
  await manager.handleInteraction(button);
  assert.doesNotMatch(replies[1], /https?:\/\//);
  assert.equal(f.writes.length, 0);
});

test("a damaged local ID file cannot block a confirmed promotion panel or erase the cache", async t => {
  const f = await stand(t);
  await writeFile(f.stateFile, "incomplete JSON");
  const existing = f.message("confirmed", f.panel().components);
  f.current.history.push(existing);
  Object.assign(f.settings, { discordMessageId: existing.id, publishedChannelId: f.current.id });
  await f.manager().refresh();
  assert.deepEqual(f.writes, [existing.id]);
  assert.deepEqual(f.pages, []);
  assert.equal(f.sends(), 0);
  assert.equal(await readFile(f.stateFile, "utf8"), "incomplete JSON");
});
