import Link from "next/link";
import {redirect} from "next/navigation";
import {Header} from "@/components/header";
import {getCurrentUser} from "@/lib/auth/session";
import {readOwnProfile} from "@/lib/profile-customization/service";
import {profileProjection} from "@/lib/profile-customization/settings";
import {ProfileView} from "@/components/profile/profile-view";
export const dynamic="force-dynamic";
export default async function ProfilePage(){const user=await getCurrentUser();if(!user)redirect("/");const data=await readOwnProfile(user.id),visible=profileProjection(data.profile,data.settings,true);return <div className="londo-page min-h-screen" data-ui-page="profile"><Header user={user}/><main className="mx-auto w-full min-w-0 max-w-[1240px] px-4 py-10 sm:px-6"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">Мой профиль</h1></div><ProfileView {...visible} owner/><Link href={`/profile/${user.id}`} className="mt-5 inline-block text-sm text-accent">Посмотреть, как профиль видят другие ↗</Link></main></div>;}
