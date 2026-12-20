import stringWidth from "string-width"

/**
 * Truncate single-line text to fit within `maxWidth` terminal cells.
 * Supports `"end"` (standard ellipsis) and `"middle"` (preserves prefix and filename tail).
 */
export function truncateCellText(
  text: string,
  maxWidth: number,
  options: { fallback?: string; mode?: "end" | "middle" } = {},
): string {
  const limit = Math.max(1, Math.floor(maxWidth))
  const singleLine = text.replace(/[\r\n]+/g, " ").trim() || options.fallback || ""
  if (!singleLine) return ""
  if (stringWidth(singleLine) <= limit) return singleLine

  const ellipsis = "…"
  const ellipsisWidth = stringWidth(ellipsis)
  if (limit <= ellipsisWidth) return ellipsis

  const chars = [...singleLine]
  if (options.mode === "middle" && limit >= 6) {
    const budget = limit - ellipsisWidth
    const headTarget = Math.max(2, Math.floor(budget * 0.42))
    const tailTarget = Math.max(2, budget - headTarget)
    let head = ""
    let headWidth = 0
    for (const ch of chars) {
      const w = stringWidth(ch)
      if (headWidth + w > headTarget) break
      head += ch
      headWidth += w
    }
    let tail = ""
    let tailWidth = 0
    for (let i = chars.length - 1; i >= 0; i--) {
      const ch = chars[i]!
      const w = stringWidth(ch)
      if (tailWidth + w > tailTarget + (headTarget - headWidth)) break
      tail = `${ch}${tail}`
      tailWidth += w
    }
    if (head && tail) return `${head.trimEnd()}${ellipsis}${tail.trimStart()}`
  }

  const budget = limit - ellipsisWidth
  let head = ""
  for (const ch of chars) {
    if (stringWidth(head + ch) > budget) break
    head += ch
  }
  return head ? `${head.trimEnd()}${ellipsis}` : ellipsis
}
