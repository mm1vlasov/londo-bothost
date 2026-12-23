import test from "node:test";
import assert from "node:assert/strict";
import { ChannelType, Collection, type Guild } from "discord.js";
import { ensureRoulettePanel, roulettePanel } from "./roulettePanel.js";

test("roulette panel links to the site, reuses its own message and ignores empty configuration", async () => {
  const messages = new Collection<string, object>();
  let sends = 0, edits = 0, fetches = 0;
  const channel = {
    type: ChannelType.GuildText,
    permissionsFor: () => ({has: () => true}),
    messages: {fetch: async () => messages},
    send: async (payload: ReturnType<typeof roulettePanel>) => {
      sends++;
      const components = payload.components.map(c => c.toJSON());
      const json = JSON.stringify(components);
      assert.match(json,/25 монет/);
      assert.match(json,/24 часа/);
      assert.ok(json.includes("https://testlondo.bothost.tech/roulette"));
      messages.set("panel",{id:"panel", author:{id:"bot"}, components, edit:async()=>{edits++}});
    },
  };
  const guild = {client:{user:{id:"bot"}},channels:{fetch:async()=>{fetches++;return channel}}} as unknown as Guild;
  await ensureRoulettePanel(guild," ");
  await assert.rejects(ensureRoulettePanel(guild,"invalid"),/ROULETTE_MESSAGE/);
  assert.equal(fetches,0);
  await ensureRoulettePanel(guild,"123456789012345678");
  await ensureRoulettePanel(guild,"123456789012345678");
  assert.deepEqual([sends,edits],[1,1]);
});
