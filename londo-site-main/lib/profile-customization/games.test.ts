import assert from "node:assert/strict";
import test from "node:test";
import { GAMES, GAME_LIMIT, gameFromName, gameLabel, validateGameCollection } from "./games";
import { defaultSettings, profileProjection, validateSettings } from "./settings";

test("a ninth game keeps its name, order and favorite across a settings round-trip", () => {
  const custom = gameFromName("  Ведьмак   3  ");
  const games = [custom, ...GAMES];
  const settings = validateSettings({ ...defaultSettings(), games, favoriteGame: custom }, []);
  assert.deepEqual(validateSettings(JSON.parse(JSON.stringify(settings)), []), settings);
  assert.deepEqual(settings.games, games);
  assert.equal(gameLabel(settings.favoriteGame!), "Ведьмак 3");
  const profile = { displayName: "Tester", avatarUrl: null };
  const hidden = { ...settings, showGames: false };
  assert.deepEqual(profileProjection(profile, hidden).settings.games, []);
  assert.equal(profileProjection(profile, hidden).settings.favoriteGame, null);
  assert.equal(profileProjection(profile, hidden, true).settings.favoriteGame, custom);
});

test("catalog names, IDs, case and extra spaces cannot produce duplicate games", () => {
  for (const name of ["cs2", "Counter-strike 2", "  ＣＳ２ "]) assert.equal(gameFromName(name), "CS2");
  assert.throws(() => validateGameCollection(["CS2", "custom:Counter-Strike 2"], null));
  assert.throws(() => validateGameCollection(["custom:Тест", "custom: тест "], null));
  assert.equal(validateGameCollection(["custom:Hades"], "custom:HADES").favoriteGame, "custom:Hades");
  assert.throws(() => validateGameCollection([], "custom:Hades"));
});

test("invalid stored IDs, blank, oversized or multiline titles and excessive collections are rejected", () => {
  for (const name of ["", "   ", "A".repeat(81), "A\nB", "\u202E"]) assert.throws(() => gameFromName(name));
  for (const invalid of ["unlisted-id", 2, null]) assert.throws(() => validateGameCollection([invalid], null));
  const games = Array.from({ length: GAME_LIMIT }, (_, i) => gameFromName("Game " + i));
  assert.equal(validateGameCollection(games, null).games.length, GAME_LIMIT);
  assert.throws(() => validateGameCollection([...games, "RUST"], null));
});
