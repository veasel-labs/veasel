import type { KeyEvent } from "@opentui/core"
import { moveSettingsListIndex } from "../../settings-flow"

type ListMovement = Parameters<typeof moveSettingsListIndex>[2]

export type ScrollTarget = {
  scrollBy(delta: number): void
  scrollTo(position: number): void
}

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

export function listPageInfo(
  selected: number,
  count: number,
  pageSize: number,
): { page: number; totalPages: number } {
  if (count <= 0) return { page: 1, totalPages: 1 }
  const size = Math.max(1, Math.floor(pageSize))
  const safeSelected = Math.min(Math.max(0, selected), count - 1)
  const totalPages = Math.max(1, Math.ceil(count / size))
  const page = Math.min(totalPages, Math.floor(safeSelected / size) + 1)
  return { page, totalPages }
}

export function listPageStatus(selected: number, count: number, pageSize: number): string {
  const { page, totalPages } = listPageInfo(selected, count, pageSize)
  return `Page ${page}/${totalPages}`
}

export function listMatchStatus(selected: number, count: number, pageSize?: number): string {
  const matches = `${count} match${count === 1 ? "" : "es"}`
  if (count <= 1) return matches
  const safeSelected = Math.min(Math.max(0, selected), count - 1)
  const pos = `${safeSelected + 1}/${count}`
  if (pageSize !== undefined && pageSize > 0) {
    const { page, totalPages } = listPageInfo(safeSelected, count, pageSize)
    if (totalPages > 1) return `${matches} · ${pos} · Page ${page}/${totalPages}`
  }
  return `${matches} · ${pos}`
}

/** Apply standard listMovement navigation to any scrollbox or scroll adapter. */
export function scrollBoxMovement(
  key: KeyEvent,
  scroll: ScrollTarget | undefined,
  pageStep: number,
): boolean {
  const movement = listMovement(key)
  if (!movement) return false
  key.preventDefault()
  if (!scroll) return true
  const step = Math.max(1, Math.floor(pageStep))
  switch (movement) {
    case "up":
      scroll.scrollBy(-1)
      break
    case "down":
      scroll.scrollBy(1)
      break
    case "pageup":
      scroll.scrollBy(-step)
      break
    case "pagedown":
      scroll.scrollBy(step)
      break
    case "home":
      scroll.scrollTo(0)
      break
    case "end":
      scroll.scrollTo(Number.MAX_SAFE_INTEGER)
      break
  }
  return true
}
