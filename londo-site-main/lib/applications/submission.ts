import type { SessionUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { membership } from "./membership";
import { isSubmissionKey } from "./draft";
import { parseApplicationAnswers, isValidDiscordApplicationNickname } from "./answers";
import { ApplicationInputError, createFamilyApplication, isActiveApplicationConflict } from "./intake";

export class SubmissionError extends Error {
  constructor(readonly code: "NOT_MEMBER" | "MEMBERSHIP_UNAVAILABLE" | "MEMBERSHIP_AUTHORIZE" | "ACTIVE_APPLICATION", readonly status: number, message: string) {
    super(message);
  }
}

export async function submitOnSite(user: Pick<SessionUser, "id" | "discordId" | "username" | "displayName" | "avatarUrl">,
  family: unknown, input: unknown, key?: unknown, verifyMember = membership) {
  if (family !== "MEMPHIS") throw new ApplicationInputError("Выберите сервер Memphis.");
  if (key !== undefined && !isSubmissionKey(key)) throw new ApplicationInputError("Некорректный идентификатор отправки.");
  const submissionKey = typeof key === "string" ? key.toLowerCase() : null;
  const receipt = () => submissionKey ? prisma.familyApplication.findUnique({
    where: { discordUserId_submissionKey: { discordUserId: user.discordId, submissionKey } }, select: { id: true },
  }) : null;
  const previous = await receipt();
  if (previous) return { id: previous.id, replayed: true };

  const answers = parseApplicationAnswers(input);
  if (!answers) throw new ApplicationInputError("Проверьте обязательные поля, возраст и ссылку на скриншот.");
  if (!isValidDiscordApplicationNickname(answers)) throw new ApplicationInputError("Игровой никнейм вместе со статиком должен занимать не более 32 символов.");
  const status = await verifyMember(user.discordId);
  if (status === "NOT_MEMBER") throw new SubmissionError("NOT_MEMBER", 403, "Для подачи заявки необходимо находиться на Discord-сервере LONDO.");
  if (status === "AUTHORIZE") throw new SubmissionError("MEMBERSHIP_AUTHORIZE", 403, "Подтверди участие через Discord ещё раз. Ответы сохранены в черновике.");
  if (status === "GUILD_UNREACHABLE") throw new SubmissionError("MEMBERSHIP_UNAVAILABLE", 503, "Discord не открыл этот сервер. Проверь участие выбранного аккаунта и ID сервера в настройках сайта.");
  if (status === "GUILD_NOT_CONFIGURED") throw new SubmissionError("MEMBERSHIP_UNAVAILABLE", 503, "Для проверки заявки укажи DISCORD_GUILD_ID в настройках тестового сайта.");
  if (status !== "MEMBER") throw new SubmissionError("MEMBERSHIP_UNAVAILABLE", 503, "Сайт временно не может проверить участие в Discord. Попробуй отправить анкету ещё раз.");
  try {
    const saved = await createFamilyApplication({
      family, answers, discordUserId: user.discordId, discordUsername: user.username, discordDisplayName: user.displayName, discordAvatar: user.avatarUrl,
    }, { actorId: user.id, submissionKey });
    return { id: saved.id, replayed: false };
  } catch (error) {
    if (!isActiveApplicationConflict(error)) throw error;
    // A concurrent submit may have committed between our first lookup and INSERT.
    const saved = await receipt();
    if (saved) return { id: saved.id, replayed: true };
    throw new SubmissionError("ACTIVE_APPLICATION", 409, "У тебя уже есть активная заявка. Посмотри её в разделе «Мои заявки».");
  }
}
