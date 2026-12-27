import {reviewKinds} from "@/lib/team/access";
import {Header} from "@/components/header";
import Link from "next/link";
import { FamilySpace } from "@/components/family-space";
import { getCurrentUser } from "@/lib/auth/session";
import { canAccessFamilySpace } from "@/lib/families/access";
import { getFamilyRosterStats } from "@/lib/roster/data";
import { redirect } from "next/navigation";

export default async function MemphisPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  if (!canAccessFamilySpace(user,"MEMPHIS")) {
    const teams=await reviewKinds(user).catch(()=>[]);
    if(teams.length) return <div className="londo-page min-h-screen"><Header user={user}/>
      <main className="mx-auto max-w-3xl p-6 grid gap-4">
        <h1 className="text-3xl font-semibold">Панель рекрута</h1>
        {teams.map(k=><Link key={k} href={"/memphis/team?kind="+k} className="londo-ui-surface p-5">
          {k==="recruit"?"Заявки на рекрута":"Заявки на медиа"} ↗
        </Link>)}
      </main></div>;
  }
  if (user.effectiveAccess === "HIGH_STAFF") redirect("/memphis/afk");
  if (!canAccessFamilySpace(user, "MEMPHIS")) redirect("/access-denied");
  const stats = await getFamilyRosterStats("MEMPHIS");
  return <FamilySpace user={user} family="MEMPHIS" applicationsHref="/applications/memphis" stats={stats} />;
}
