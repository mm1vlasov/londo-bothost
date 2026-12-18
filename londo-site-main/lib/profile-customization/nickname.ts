type Identity = { gameNickname: string | null; staticId: string | null };
export function desiredNickname(custom: Identity, application: Identity | null, username: string): string | null {
  if (!application && !custom.gameNickname && !custom.staticId) return null;
  const name = custom.gameNickname || application?.gameNickname || username;
  const id = custom.staticId || application?.staticId;
  const nickname = id ? `${name} | ${id}` : name;
  if (Array.from(nickname).length > 32 || /[\r\n\t]/u.test(nickname)) {
    throw Error("Ник вместе со статиком должен помещаться в 32 символа и занимать одну строку.");
  }
  return nickname;
}
