import { randomInt } from "node:crypto";
import { ApplicationCommandOptionType, type ChatInputApplicationCommandData, type ChatInputCommandInteraction } from "discord.js";

const sides = ["Орёл", "Решка"];
const faces = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const maxDice = 5;

export const games: ChatInputApplicationCommandData[] = [
  { name: "монетка", description: "Подбросить монетку и попробовать угадать сторону", options: [
    { name: "сторона", description: "Ваш прогноз", type: ApplicationCommandOptionType.String,
      choices: sides.map(name => ({ name, value: name })) },
  ] },
  { name: "кости", description: "Бросить шестигранные кости и узнать сумму", options: [
    { name: "количество", description: "От 1 до 5 костей, по умолчанию 2", type: ApplicationCommandOptionType.Integer,
      minValue: 1, maxValue: maxDice },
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

export async function playGame(interaction: ChatInputCommandInteraction) {
  const content = interaction.commandName === "монетка"
    ? flip(interaction.options.getString("сторона"))
    : roll(interaction.options.getInteger("количество") ?? 2);
  await interaction.reply({content, allowedMentions:{parse:[]}});
}
