import type {ReactNode} from "react";
import {getRankColor,type RankColors} from "@/lib/rank-appearance/rules";
import {profileNameStyle} from "@/lib/profile-customization/name-accent";
/** Pure presentation: no fetch or per-label database queries. */
export function RankLabel({roleId,colors,children}:{roleId?:string|null;colors?:RankColors;children:ReactNode}){return <span className={String(children).endsWith("Londest Recruit") ? "rank-chief" : undefined} data-rank-role={roleId??undefined} style={rankStyle(getRankColor(roleId,colors))}>{children}</span>;}

function rankStyle(value: string) {
  const [start, end] = value.split(",");
  if (!end) return profileNameStyle(start);
  return {
    backgroundImage: `linear-gradient(90deg, ${start}, ${end})`,
    backgroundClip: "text",
    WebkitBackgroundClip: "text",
    color: "transparent",
    textShadow: "none",
  };
}
