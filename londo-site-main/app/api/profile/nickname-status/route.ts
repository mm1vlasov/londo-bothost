import { getCurrentUser } from "@/lib/auth/session";
import { noStore, unauthorized } from "@/lib/giveaways/internal";
import { readNicknameSync } from "@/lib/profile-customization/service";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return unauthorized();
  return noStore({ nicknameSync: await readNicknameSync(user.id) });
}
