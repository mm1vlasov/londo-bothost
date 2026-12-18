import { REST, Routes } from "discord.js";

/** In a split deployment validate the token before opening queues or processing guild events. */
export async function verifyMainIdentity(token: string, env: Record<string, string | undefined>,
  identify = async (credential: string) => new REST().setToken(credential).get(Routes.user()) as Promise<{ id: string }>) {
  const expected = env.DISCORD_MAIN_APPLICATION_ID?.trim();
  const recruit = env.DISCORD_RECRUIT_APPLICATION_ID?.trim();
  if (!expected && !recruit) return;
  if (!expected || !/^\d{17,20}$/.test(expected) || (recruit && (!/^\d{17,20}$/.test(recruit) || recruit === expected))) {
    throw Error("Проверьте Application ID основного и рекрутингового ботов.");
  }
  if ((await identify(token)).id !== expected) throw Error("DISCORD_BOT_TOKEN принадлежит другому приложению.");
}
