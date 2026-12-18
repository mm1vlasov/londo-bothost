"use client";

import { useFormStatus } from "react-dom";

export function SaveBirthdayButton() {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className="londo-button min-h-12 px-5">
    {pending ? "Сохраняем…" : "Сохранить дату"}
  </button>;
}
