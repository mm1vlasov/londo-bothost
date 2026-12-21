import { getCurrentUser } from "@/lib/auth/session";
import { canManageAfk } from "./policy";
export { canManageAfk };

export async function getAfkStaffUser(family: string) {
  const user = await getCurrentUser();
  return canManageAfk(user, family) ? user : null;
}
