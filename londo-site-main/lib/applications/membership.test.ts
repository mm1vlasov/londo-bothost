import test from "node:test";
import assert from "node:assert/strict";
import { createMembershipGrant, currentDiscordMembership, MEMBERSHIP_SCOPES, readMembershipGrant } from "./membership";

const guild = "810000000000000001";
const member = "810000000000000002";
const grantToken = "local-test-access";
test("the temporary application grant belongs to one session, account, server and time window", () => {
  const prior = process.env.DISCORD_OAUTH_ENCRYPTION_KEY;
  process.env.DISCORD_OAUTH_ENCRYPTION_KEY = "66".repeat(32);
  try {
    assert.equal(MEMBERSHIP_SCOPES, "identify guilds.members.read");
    const { value, maxAge } = createMembershipGrant(member, "session", guild, grantToken, 7200);
    assert.equal(maxAge, 3600);
    assert.equal(readMembershipGrant(value, "session", member, guild), grantToken);
    for (const args of [["other", member, guild], ["session", guild, member], ["session", member, member]] as const) {
      assert.equal(readMembershipGrant(value, args[0], args[1], args[2]), null);
    }
    assert.equal(readMembershipGrant(value + "00", "session", member, guild), null);
    const expired = createMembershipGrant(member, "session", guild, grantToken, 0);
    assert.equal(readMembershipGrant(expired.value, "session", member, guild), null);
  } finally {
    if (prior === undefined) delete process.env.DISCORD_OAUTH_ENCRYPTION_KEY;
    else process.env.DISCORD_OAUTH_ENCRYPTION_KEY = prior;
  }
});

test("every membership decision uses the current user's guild member route and handles Discord failures", async () => {
  for (const [status, body, expected] of [
    [200, { user: { id: member }, roles: [] }, "MEMBER"],
    [200, { user: { id: guild }, roles: [] }, "UNAVAILABLE"],
    [200, {}, "UNAVAILABLE"],
    [404, { code: 10007 }, "NOT_MEMBER"],
    [404, { code: 10004 }, "GUILD_UNREACHABLE"],
    [403, { code: 50001 }, "GUILD_UNREACHABLE"],
    [401, {}, "AUTHORIZE"], [429, { retry_after: 1 }, "UNAVAILABLE"], [503, {}, "UNAVAILABLE"],
  ] as const) {
    const result = await currentDiscordMembership(grantToken, guild, member, async (url, init) => {
      assert.equal(url, "https://discord.com/api/v10/users/@me/guilds/" + guild + "/member");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer " + grantToken);
      assert.equal(init?.cache, "no-store");
      return Response.json(body, { status });
    });
    assert.equal(result, expected);
  }
});
