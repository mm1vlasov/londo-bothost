import assert from "node:assert/strict";
import test from "node:test";
import { ApplicationCommandType, Client, type RESTPostAPIChatInputApplicationCommandsJSONBody } from "discord.js";
import { registerMainCommands } from "./mainCommands.js";

test("main registration preserves other commands and only writes changed definitions", async t => {
  const appId = "850000000000000001", guildId = "850000000000000002";
  const client = new Client({ intents: [] });
  t.after(() => client.destroy());
  Object.assign(client, { application: { id: appId } });
  const base = "/applications/" + appId + "/guilds/" + guildId + "/commands";
  type Stored = Omit<RESTPostAPIChatInputApplicationCommandsJSONBody, "type"> & { id: string; type: ApplicationCommandType };
  const stored = new Map<string, Stored>([
    ["10", { id: "10", type: ApplicationCommandType.ChatInput, name: "status", description: "Состояние" }],
    ["11", { id: "11", type: ApplicationCommandType.User, name: "setup-guide", description: "" }],
    ["12", { id: "12", type: ApplicationCommandType.ChatInput, name: "setup-guide", description: "Старая версия" }],
  ]);
  const writes: string[] = [];
  let failFirstCreate = true;
  t.mock.method(client.rest, "request", async ({ method, fullRoute, body }: { method: string; fullRoute: string; body?: Stored }) => {
    if (fullRoute === "/guilds/" + guildId && method === "GET") return { id: guildId, name: "Stand", roles: [], emojis: [], features: [] };
    if (fullRoute === base && method === "GET") return [...stored.values()];
    assert.ok((method === "POST" && fullRoute === base) || (method === "PATCH" && fullRoute === base + "/12"));
    assert.ok(body);
    if (body.name === "setup-applications" && failFirstCreate) throw Error("Discord unavailable");
    const id = method === "POST" ? String(20 + stored.size) : "12";
    const row = { ...body, id };
    stored.set(id, row);
    writes.push(method + " " + body.name);
    return row;
  });
  const guild = await client.guilds.fetch(guildId);
  await registerMainCommands(guild);
  assert.deepEqual(writes.length, 11);
  assert.ok(writes.includes("POST test-stream"));
  failFirstCreate = false;
  await registerMainCommands(guild);
  assert.equal(writes.length, 12);
  assert.equal(writes.at(-1), "POST setup-applications");
  assert.ok(writes.includes("PATCH setup-guide"));
  assert.equal(stored.get("10")?.name, "status");
  assert.equal(stored.get("11")?.type, ApplicationCommandType.User);
  const owned = [...stored.values()].filter(c => c.type === ApplicationCommandType.ChatInput && c.name !== "status");
  assert.equal(owned.filter(c => c.default_member_permissions === "8").length, 9);
  assert.equal(owned.find(c => c.name === "setup-promotions")?.default_member_permissions, null);
  for (const name of ["монетка","кости"]) assert.equal(owned.find(c => c.name === name)?.default_member_permissions, null);
  assert.deepEqual(owned.find(c => c.name === "twitch-add")?.options?.map(o => [o.name, o.type, "required" in o && o.required]), [["user", 6, true], ["login", 3, true]]);
  writes.length = 0;
  await registerMainCommands(guild);
  assert.deepEqual(writes, []);
});
