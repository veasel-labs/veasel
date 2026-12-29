import type { KeyEvent } from "@opentui/core"
import { moveSettingsListIndex } from "../../settings-flow"

type ListMovement = Parameters<typeof moveSettingsListIndex>[2]

/** Leave printable input, selection modifiers and text-editing chords to the filter. */
export function listMovement(key: KeyEvent): ListMovement | undefined {
  if (key.ctrl || key.meta || key.shift || key.option || key.super) return
  switch (key.name) {
    case "up": case "kpup": return "up"
    case "down": case "kpdown": return "down"
    case "home": case "kphome": return "home"
    case "end": case "kpend": return "end"
    case "pageup": case "ppage": case "kppageup": return "pageup"
    case "pagedown": case "npage": case "kppagedown": return "pagedown"
  }
}

export { moveSettingsListIndex as moveListIndex }

export function listWindowStart(selected: number, count: number, size: number): number {
  return Math.max(0, Math.min(selected - Math.floor(size / 2), count - size))
}

export function listMatchStatus(selected: number, count: number): string {
  const matches = `${count} match${count === 1 ? "" : "es"}`
  return count > 1 ? `${matches} · ${selected + 1}/${count}` : matches
}
