import { randomInt } from "node:crypto";
import type { SiteLogConfig } from "../config/siteLogs.js";
import { MessageFlags, ApplicationCommandOptionType, type ChatInputApplicationCommandData, type ChatInputCommandInteraction } from "discord.js";

const sides = ["Орёл", "Решка"];
const faces = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const maxDice = 5;
const wager = {name:"ставка",type:ApplicationCommandOptionType.Integer,minValue:1,maxValue:10000,
  description:"От 1 до 10 000 монет LONDO. Победа ×2, ничья — возврат. Без ставки игра бесплатная."} as const;

export const games: ChatInputApplicationCommandData[] = [
  { name: "монетка", description: "Подбросить монетку и попробовать угадать сторону", options: [
    { name: "сторона", description: "Ваш прогноз", type: ApplicationCommandOptionType.String,
      choices: sides.map(name => ({ name, value: name })) },
    wager,
  ] },
  { name: "кости", description: "Бросить кости. При ставке играете против бота, побеждает большая сумма", options: [
    { name: "количество", description: "От 1 до 5 костей, по умолчанию 2", type: ApplicationCommandOptionType.Integer,
      minValue: 1, maxValue: maxDice },
    wager,
  ] },
];

export function flip(guess: string | null, draw: (limit:number)=>number = randomInt) {
  const result = sides[draw(2)];
  const verdict = guess ? "\nВаш выбор — " + guess + (guess === result ? ". Угадали!" : ". Не угадали.") : "";
  return "🪙 **" + result + "**" + verdict;
}

export function roll(count: number, draw: (limit:number)=>number = randomInt) {
  if (!Number.isInteger(count) || count < 1 || count > maxDice) throw new RangeError("Недопустимое количество костей");
  const values = Array.from({length:count}, () => draw(6)+1);
  const total = values.reduce((a,b)=>a+b,0);
  return "🎲 " + values.map(n=>faces[n-1]).join("  ") + "\n" +
    (count > 1 ? values.join(" + ") + " = " : "") + "**" + total + "**";
}

export async function playGame(interaction: ChatInputCommandInteraction, site:SiteLogConfig|null) {
  const stake=interaction.options.getInteger("ставка");
  if(stake!==null) {
    const coin=interaction.commandName==="монетка";
    const guess=coin ? interaction.options.getString("сторона") : null;
    if(!site || (coin && !guess)) {
      await interaction.reply({flags:MessageFlags.Ephemeral,content:!site?"Ставки временно недоступны.":"Для ставки выберите сторону монетки."});
      return;
    }
    await interaction.deferReply();
    const data={id:interaction.id,user:interaction.user.id,stake,...(coin ? {game:"coin",guess} : {game:"dice",count:interaction.options.getInteger("количество")??2})};
    let content="Не удалось подтвердить результат. Проверьте баланс перед новой ставкой. Номер игры "+interaction.id;
    for(let i=0;i<2;i++) {
      try {
        const response=await fetch(new URL("/api/internal/games",site.siteUrl),{
          method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
          headers:{"content-type":"application/json","x-londo-bot-secret":site.apiSecret},body:JSON.stringify(data)
        });
        if(response.status>=500) continue;
        const result=await response.json() as {message?:string;error?:string};
        content=result.message??result.error??content;
        break;
      } catch { /* Retry only the original interaction ID. */ }
    }
    await interaction.editReply({content,allowedMentions:{parse:[]}});
    return;
  }
  const content = interaction.commandName === "монетка"
    ? flip(interaction.options.getString("сторона"))
    : roll(interaction.options.getInteger("количество") ?? 2);
  await interaction.reply({content, allowedMentions:{parse:[]}});
}
