/** Pure filter / grouping helpers for DialogSelect (unit-tested without OpenTUI). */
import stringWidth from "string-width"
import { truncateCellText } from "../text-fit"

export type DialogSelectOption<T = string> = {
  title: string
  value: T
  description?: string
  /** One-line identity shown below the selected option on compact terminals. */
  compactDescription?: string
  category?: string
  /** Extra fuzzy haystack (keywords, ids). */
  searchText?: string
  /** Persistent notice for the highlighted option, including compact layouts. */
  notice?: string
  disabled?: boolean
  /** Keep visible during search/category filtering (e.g. loading or load-more rows). */
  pinned?: boolean
  footer?: string
}

export type FilterSelectOptionsConfig = {
  /** Skip local text matching when results are filtered remotely by the caller. */
  remoteFilter?: boolean
  /** Optional active category tab name; empty/undefined shows all categories. */
  category?: string
}

/** Case-insensitive subsequence score; higher is better. -1 = no match. */
export function fuzzyScore(haystack: string, needle: string): number {
  const text = haystack.toLowerCase()
  const query = needle.toLowerCase().trim()
  if (!query) return 0
  if (text === query) return 1_000
  if (text.startsWith(query)) return 800 - Math.min(text.length, 200)
  if (text.includes(query)) return 500 - Math.min(text.indexOf(query), 200)

  let score = 0
  let from = 0
  for (const char of query) {
    const at = text.indexOf(char, from)
    if (at < 0) return -1
    score += at === from ? 3 : 1
    from = at + 1
  }
  return score
}

/** Extract distinct non-empty category names in order of first appearance. */
export function extractSelectCategories<T>(
  options: readonly DialogSelectOption<T>[],
): string[] {
  const seen = new Set<string>()
  const categories: string[] = []
  for (const option of options) {
    if (option.pinned) continue
    const category = option.category?.trim()
    if (!category || seen.has(category)) continue
    seen.add(category)
    categories.push(category)
  }
  return categories
}

export function filterSelectOptions<T>(
  options: readonly DialogSelectOption<T>[],
  query: string,
  config?: FilterSelectOptionsConfig,
): DialogSelectOption<T>[] {
  const activeCategory = config?.category?.trim()
  const scoped = activeCategory
    ? options.filter((option) => option.pinned === true || option.category === activeCategory)
    : [...options]

  if (config?.remoteFilter) return scoped

  const trimmed = query.trim()
  if (!trimmed) return scoped

  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean)
  const pinned: DialogSelectOption<T>[] = []
  const ranked: Array<{ option: DialogSelectOption<T>; total: number }> = []

  for (const option of scoped) {
    if (option.pinned) {
      pinned.push(option)
      continue
    }
    const fields = [
      option.title,
      option.category ?? "",
      option.searchText ?? "",
      option.description ?? "",
      option.footer ?? "",
    ]
    let total = 0
    let matched = true
    for (const token of tokens) {
      let best = -1
      for (const field of fields) {
        best = Math.max(best, fuzzyScore(field, token))
      }
      if (best < 0) {
        matched = false
        break
      }
      // Title matches weigh more (OpenCode-style priority).
      total += best + fuzzyScore(option.title, token)
    }
    if (matched) ranked.push({ option, total })
  }

  ranked.sort((a, b) => b.total - a.total)
  return [...ranked.map((entry) => entry.option), ...pinned]
}

/**
 * Format title and detail segments with balanced width caps so neither title
 * nor footer/description gets crushed off-screen.
 */
export function formatSelectRowSegments<T>(
  option: Pick<DialogSelectOption<T>, "title" | "description" | "footer" | "category">,
  contentWidth: number,
  flatMode: boolean,
  compact: boolean,
): { title: string; detail: string } {
  // Reserve 2 cells for horizontal padding and 2 cells for the row marker.
  const innerWidth = Math.max(8, Math.floor(contentWidth) - 4)
  const desc = option.description?.replace(/[\r\n]+/g, " ").trim() ?? ""
  const footer = option.footer?.replace(/[\r\n]+/g, " ").trim() ?? ""
  const cat = flatMode ? (option.category?.replace(/[\r\n]+/g, " ").trim() ?? "") : ""

  const combinedRaw =
    desc && footer && desc !== footer
      ? `${desc} · ${footer}`
      : desc || footer || cat

  if (compact || !combinedRaw) {
    return { title: truncateCellText(option.title, innerWidth), detail: "" }
  }

  const gap = 2
  const rawTitleWidth = stringWidth(option.title)
  const rawDetailWidth = stringWidth(combinedRaw)

  if (rawTitleWidth + gap + rawDetailWidth <= innerWidth) {
    return { title: option.title, detail: combinedRaw }
  }

  const minDetail = Math.min(rawDetailWidth, Math.max(10, Math.floor(innerWidth * 0.28)))
  const titleBudget = Math.max(8, Math.min(rawTitleWidth, innerWidth - gap - minDetail))
  const detailBudget = Math.max(0, innerWidth - gap - titleBudget)
  const title = truncateCellText(option.title, titleBudget)

  if (detailBudget <= 0) {
    return { title: truncateCellText(option.title, innerWidth), detail: "" }
  }

  // When both description and footer exist, preserve footer visibility so
  // badges/usage/warnings do not vanish behind a long description.
  if (desc && footer && desc !== footer) {
    const sep = " · "
    const sepWidth = stringWidth(sep)
    const maxFooter = Math.max(6, Math.floor(detailBudget * 0.48))
    const fitFooter = truncateCellText(footer, Math.min(stringWidth(footer), maxFooter))
    const descBudget = detailBudget - stringWidth(fitFooter) - sepWidth
    if (descBudget >= 6) {
      return {
        title,
        detail: `${truncateCellText(desc, descBudget)}${sep}${fitFooter}`,
      }
    }
    return { title, detail: truncateCellText(combinedRaw, detailBudget) }
  }

  return { title, detail: truncateCellText(combinedRaw, detailBudget) }
}

export type VisibleCategoryTab = {
  index: number
  label: string
  active: boolean
}

/**
 * Window category tabs ("All" + distinct categories) to a single terminal line
 * centered around the active tab so the strip never wraps or overflows.
 */
export function visibleCategoryTabs(
  categories: readonly string[],
  activeIndex: number,
  maxWidth: number,
): { tabs: VisibleCategoryTab[]; hasLeft: boolean; hasRight: boolean } {
  const allLabels = ["All", ...categories]
  if (allLabels.length <= 1) return { tabs: [], hasLeft: false, hasRight: false }

  const safeActive = Math.min(Math.max(0, activeIndex), allLabels.length - 1)
  const limit = Math.max(10, Math.floor(maxWidth))
  const sepWidth = 3 // " | "
  const maxLabelWidth = Math.max(6, Math.min(18, limit - 6))
  const labels = allLabels.map((label) => truncateCellText(label, maxLabelWidth))

  let start = safeActive
  let end = safeActive + 1
  let used = stringWidth(labels[safeActive]!)

  const overflowCost = (s: number, e: number) => (s > 0 ? 2 : 0) + (e < labels.length ? 2 : 0)

  while (start > 0 || end < labels.length) {
    let grew = false
    if (end < labels.length) {
      const nextWidth = sepWidth + stringWidth(labels[end]!)
      if (used + nextWidth + overflowCost(start, end + 1) <= limit) {
        used += nextWidth
        end += 1
        grew = true
      }
    }
    if (start > 0) {
      const prevWidth = sepWidth + stringWidth(labels[start - 1]!)
      if (used + prevWidth + overflowCost(start - 1, end) <= limit) {
        used += prevWidth
        start -= 1
        grew = true
      }
    }
    if (!grew) break
  }

  const tabs: VisibleCategoryTab[] = []
  for (let i = start; i < end; i++) {
    tabs.push({ index: i, label: labels[i]!, active: i === safeActive })
  }
  return { tabs, hasLeft: start > 0, hasRight: end < labels.length }
}

/** Group filtered options by category; empty category sorts first. */
export function groupSelectOptions<T>(
  options: readonly DialogSelectOption<T>[],
  flat = false,
): Array<[string, DialogSelectOption<T>[]]> {
  if (flat || options.length === 0) {
    return options.length ? [["", [...options]]] : []
  }
  const map = new Map<string, DialogSelectOption<T>[]>()
  for (const option of options) {
    const key = option.category ?? ""
    const bucket = map.get(key)
    if (bucket) bucket.push(option)
    else map.set(key, [option])
  }
  return [...map.entries()]
}

export function moveSelectIndex(current: number, count: number, delta: number): number {
  if (count <= 0) return 0
  const next = current + delta
  if (next < 0) return count - 1
  if (next >= count) return 0
  return next
}
