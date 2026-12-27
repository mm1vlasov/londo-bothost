import {ApplyTabs,TeamApplications} from "@/components/team-applications";
import { redirect } from "next/navigation";
import { Header } from "@/components/header";
import { PromotionApplyClient } from "@/components/promotions/apply-client";
import { getCurrentUser } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function PromotionApplyPage({searchParams}:{searchParams:Promise<{kind?:string;error?:string}>}) {
  const query=await searchParams;
  const kind=query.kind==="recruit"||query.kind==="media"?query.kind:undefined;
  const user = await getCurrentUser();
  if (!user) redirect(kind ? "/api/auth/discord?next="+encodeURIComponent("/promotions/apply?kind="+kind) : "/");
  return <div className="londo-page min-h-screen"><Header user={user} /><main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6"><ApplyTabs kind={kind}/>{kind?<TeamApplications user={user} kind={kind} error={query.error}/>:<PromotionApplyClient />}</main></div>;
}
