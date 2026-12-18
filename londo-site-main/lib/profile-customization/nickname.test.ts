import assert from "node:assert/strict";
import test from "node:test";
import { desiredNickname } from "./nickname";

test("reset restores the application identity or clears the server nickname", () => {
  const cleared = {gameNickname: null, staticId: null};
  assert.equal(desiredNickname(cleared, {gameNickname: "Player", staticId: "123"}, "login"), "Player | 123");
  assert.equal(desiredNickname(cleared, null, "login"), null);
  assert.equal(desiredNickname({gameNickname: null, staticId: "99"}, null, "login"), "login | 99");
});

test("the complete Discord nickname is validated without truncating the static ID", () => {
  const gameNickname = "🐈".repeat(28);
  assert.equal(desiredNickname({gameNickname, staticId: "1"}, null, "login"), gameNickname + " | 1");
  assert.throws(() => desiredNickname({gameNickname, staticId: "12"}, null, "login"), /32/);
  assert.throws(() => desiredNickname({gameNickname: "A\nB", staticId: null}, null, "login"));
});
