export const GAMES = ["GTA_V", "CS2", "VALORANT", "DOTA_2", "MINECRAFT", "RUST", "APEX", "FORTNITE"] as const;
const labels = {
  GTA_V: "GTA V", CS2: "Counter-Strike 2", VALORANT: "Valorant", DOTA_2: "Dota 2",
  MINECRAFT: "Minecraft", RUST: "Rust", APEX: "Apex Legends", FORTNITE: "Fortnite",
};
export const GAME_LIMIT = 32;
export const GAME_NAME_LIMIT = 80;
const customPrefix = "custom:";

export function gameLabel(game: string): string {
  return game.startsWith(customPrefix) ? game.slice(customPrefix.length) : labels[game as keyof typeof labels];
}

export function gameFromName(input: string): string {
  const name = input.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const control = Array.from(input).some(ch => {
    const code = ch.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
  if (!name || name.length > GAME_NAME_LIMIT || control || /[\u202a-\u202e\u2066-\u2069]/u.test(input)) {
    throw Error(`Введите название игры длиной от 1 до ${GAME_NAME_LIMIT} символов.`);
  }
  const key = name.toLowerCase();
  return GAMES.find(id => id.toLowerCase() === key || labels[id].toLowerCase() === key) ?? customPrefix + name;
}

function gameFromStorage(input: unknown): string {
  if (typeof input === "string") {
    if (GAMES.some(game => game === input)) return input;
    if (input.startsWith(customPrefix)) return gameFromName(input.slice(customPrefix.length));
  }
  throw Error("Некорректная игра в коллекции.");
}

export function validateGameCollection(value: unknown, favorite: unknown) {
  if (!Array.isArray(value) || value.length > GAME_LIMIT) throw Error(`В коллекции может быть до ${GAME_LIMIT} игр.`);
  const games = value.map(gameFromStorage);
  const keys = games.map(game => game.toLowerCase());
  if (new Set(keys).size !== games.length) throw Error("Такая игра уже есть в коллекции.");
  const wanted = favorite == null || favorite === "" ? null : gameFromStorage(favorite);
  const favoriteGame = wanted && games[keys.indexOf(wanted.toLowerCase())];
  if (wanted && !favoriteGame) throw Error("Любимая игра должна быть в коллекции.");
  return { games, favoriteGame: favoriteGame || null };
}
