"use client";

import { GAMES, GAME_LIMIT, gameLabel, validateGameCollection } from "@/lib/profile-customization/games";
import { LondoSelect } from "./londo-select";

type Props = {
  games: string[];
  favoriteGame: string | null;
  disabled: boolean;
  accent: string;
  onChange: (games: string[], favorite: string | null) => void;
};

export function ProfileGames({ games, favoriteGame, disabled, accent, onChange }: Props) {
  function add(game: string) {
    const collection = validateGameCollection([...games, game], favoriteGame);
    onChange(collection.games, collection.favoriteGame);
  }
  function remove(game: string) {
    onChange(games.filter(item => item !== game), favoriteGame === game ? null : favoriteGame);
  }
  function move(index: number, by: number) {
    const ordered = [...games];
    [ordered[index], ordered[index + by]] = [ordered[index + by], ordered[index]];
    onChange(ordered, favoriteGame);
  }

  return <>
    {GAMES.map(game => <label className="ld-profile-toggle" key={game}>{gameLabel(game)}
      <input type="checkbox" checked={games.includes(game)} disabled={!games.includes(game) && games.length >= GAME_LIMIT}
        onChange={e => e.target.checked ? add(game) : remove(game)} />
    </label>)}
    <LondoSelect ariaLabel="Любимая игра" value={favoriteGame ?? ""} disabled={disabled} accent={accent}
      options={[{ value: "", label: "Не выбрана" }, ...games.map(value => ({ value, label: gameLabel(value) }))]}
      onValueChange={value => onChange(games, value || null)} />
    {games.map((game, index) => <div key={game} className="ld-profile-row">
      <span className="flex-1 text-sm wrap-anywhere">{index + 1}. {gameLabel(game)}</span>
      <button type="button" className="ld-profile-button" aria-label={`Поднять ${gameLabel(game)}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
      <button type="button" className="ld-profile-button" aria-label={`Опустить ${gameLabel(game)}`} disabled={index === games.length - 1} onClick={() => move(index, 1)}>↓</button>
      {game.startsWith("custom:") && <button type="button" className="ld-profile-button" aria-label={`Убрать ${gameLabel(game)}`} onClick={() => remove(game)}>Убрать</button>}
    </div>)}
  </>;
}
