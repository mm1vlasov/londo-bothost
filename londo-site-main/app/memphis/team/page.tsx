import {redirect} from "next/navigation";
import {Header} from "@/components/header";
import {TeamApplications} from "@/components/team-applications";
import {getCurrentUser} from "@/lib/auth/session";
import {reviewKinds} from "@/lib/team/access";
import Link from "next/link";

export default async function Page({searchParams}:{searchParams:Promise<{kind?:string;tab?:string;error?:string}>}){
  const user=await getCurrentUser();
  if(!user) redirect("/");
  const query=await searchParams;
  const kind=(await reviewKinds(user)).find(k=>k===query.kind);
  if(!kind) redirect("/access-denied");
  return <div className="londo-page min-h-screen"><Header user={user}/>
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link className="inline-block mb-6 text-muted" href="/memphis">← Панель рекрута</Link>
      <TeamApplications user={user} kind={kind} review tab={query.tab} error={query.error}/>
    </main></div>;
}
