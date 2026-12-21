import { Prisma } from "@prisma/client";

export type ApplicationAnswers = {
  charactersScreenshotUrl: string;
  discoverySource: string;
  gameNickname: string;
  staticId: string;
  joinReason: string;
  oocAge: string;
  gameNicknameStatic: string;
};

export function isValidDiscordApplicationNickname(answers: Pick<ApplicationAnswers, "gameNickname" | "staticId">): boolean {
  return Array.from(`${answers.gameNickname} | ${answers.staticId}`).length <= 32;
}

function readAnswer(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const text = value.trim();
  return text && text.length <= maxLength ? text : null;
}

// Legacy applications can lack fields now required by the submission form.
export function applicationIdentity(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  const [name, id] = typeof a.gameNicknameStatic === "string" ? a.gameNicknameStatic.split("|") : [];
  const gameNickname = readAnswer(a.gameNickname, 32) ?? readAnswer(name, 32);
  const staticId = readAnswer(a.staticId, 30) ?? readAnswer(id, 30);
  return staticId ? { gameNickname, staticId } : null;
}

export function parseApplicationAnswers(value: unknown): ApplicationAnswers | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const answers = value as Record<string, unknown>;
  const legacy = typeof answers.gameNicknameStatic === "string" ? answers.gameNicknameStatic.split("|") : [];
  const gameNickname = readAnswer(answers.gameNickname ?? legacy[0], 32);
  const staticId = readAnswer(answers.staticId, 30) ?? readAnswer(legacy.slice(1).join("|"), 30);
  const oocAge = readAnswer(answers.oocAge, 20);
  const joinReason = readAnswer(answers.joinReason, 2_000);
  const discoverySource = readAnswer(answers.discoverySource, 1_000);
  const charactersScreenshotUrl = readAnswer(answers.charactersScreenshotUrl, 500);

  if (
    !gameNickname ||
    !staticId ||
    !oocAge ||
    !joinReason ||
    !discoverySource ||
    !charactersScreenshotUrl
  ) {
    return null;
  }

  const ageMatch = /^(\d{1,2})(?:\s*(?:лет|года?|years?))?$/i.exec(oocAge);
  const age = ageMatch ? Number(ageMatch[1]) : NaN;
  if (!Number.isInteger(age) || age < 16 || age > 99) {
    return null;
  }

  try {
    const screenshotUrl = new URL(charactersScreenshotUrl);
    if (screenshotUrl.protocol !== "http:" && screenshotUrl.protocol !== "https:") {
      return null;
    }
  } catch {
    return null;
  }

  return {
    charactersScreenshotUrl,
    discoverySource,
    gameNickname,
    staticId,
    gameNicknameStatic: `${gameNickname} | ${staticId}`,
    joinReason,
    oocAge,
  };
}

export function asApplicationAnswersJson(
  answers: ApplicationAnswers,
): Prisma.InputJsonValue {
  return answers;
}
