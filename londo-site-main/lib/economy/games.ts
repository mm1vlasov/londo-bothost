import { randomInt } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma";

type Bet = { user: string; id: string; stake: number } &
  ({ game: "coin"; guess: "Орёл" | "Решка" } | { game: "dice"; count: number });

export function parseBet(raw: unknown): Bet | null {
  if (!raw || typeof raw !== "object") return null;
  const {user,id,stake,game,guess,count} = raw as Record<string,unknown>;
  if (typeof user !== "string" || typeof id !== "string" || !/^\d{17,20}$/.test(user) || !/^\d{17,20}$/.test(id)) return null;
  if (typeof stake !== "number" || !Number.isInteger(stake) || stake < 1 || stake > 10000) return null;
  if (game === "coin" && (guess === "Орёл" || guess === "Решка")) return {user,id,stake,game,guess};
  if (game === "dice" && typeof count === "number" && Number.isInteger(count) && count >= 1 && count <= 5) return {user,id,stake,game,count};
  return null;
}

export function outcome(bet: Bet, draw: (n:number)=>number = randomInt) {
  if (bet.game === "coin") {
    const side = draw(2) ? "Решка" : "Орёл";
    return {text: "🪙 Ваш выбор — "+bet.guess+". Выпало — **"+side+"**.", delta: side === bet.guess ? bet.stake : -bet.stake};
  }
  const count=bet.count;
  function roll() {
    const dice = Array.from({length:count},()=>draw(6)+1);
    const total = dice.reduce((a,b)=>a+b,0);
    return {total, label:dice.length===1 ? "**"+total+"**" : dice.join(" + ")+" = **"+total+"**"};
  }
  const player=roll(), bot=roll();
  return {text:"🎲 Вы — "+player.label+"\nБот — "+bot.label, delta:Math.sign(player.total-bot.total)*bet.stake};
}

export async function playBet(bet: Bet, db=prisma, draw:(n:number)=>number=randomInt) {
  const discordUserId=bet.user, sourceId="game:"+bet.id;
  const signature=JSON.stringify(bet);
  return db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT discord_user_id FROM voice_profiles WHERE discord_user_id=${discordUserId} FOR UPDATE`;
    const previous=await tx.economyTransaction.findUnique({where:{sourceId}});
    if(previous) {
      const saved=previous.metadata as {signature:string;message:string};
      if(previous.discordUserId!==discordUserId || saved.signature!==signature) return {error:"Команда уже обработана с другими параметрами."};
      return {message:saved.message};
    }
    const profile=await tx.voiceProfile.findUnique({where:{discordUserId}});
    if(!profile || profile.balance.lt(bet.stake)) return {error:"Недостаточно монет LONDO для этой ставки."};
    if(profile.balance.plus(bet.stake).gt(new Prisma.Decimal("9999999999999999.9999"))) return {error:"Выигрыш превысит лимит баланса."};
    const {text,delta}=outcome(bet,draw);
    const verdict=delta===0?"Ничья. Ставка возвращена.":delta>0?"Победа! +"+delta:"Проигрыш −"+bet.stake;
    const message=text+"\nСтавка "+bet.stake+" 🪙 · **"+verdict+"**";
    const common={discordUserId,source:"DISCORD_GAME" as const, metadata:{signature,message}};
    await tx.economyTransaction.create({data:{...common,sourceId,amount:bet.stake,type:"DEBIT",reason:"GAME_STAKE"}});
    if(delta>=0) await tx.economyTransaction.create({data:{...common,sourceId:sourceId+":pay",amount:bet.stake+delta,type:"CREDIT",reason:"GAME_PAYOUT"}});
    await tx.voiceProfile.update({where:{discordUserId},data:{balance:{increment:delta}}});
    return {message};
  });
}
