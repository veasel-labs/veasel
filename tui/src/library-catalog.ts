import type { ApiLibraryEntry, LibraryInstallOptions } from "./api-client"
import { wrappedLineCount } from "./solid/ui/dialog-layout"

export function hasDangerousLibraryPermissions(
  entry: Pick<ApiLibraryEntry, "permissions_summary">,
): boolean {
  const match = /\bdangerous_permissions=([^\s]+)/i.exec(entry.permissions_summary)
  if (!match) return false
  const value = match[1]?.trim().toLowerCase() ?? ""
  return value.length > 0 && value !== "none"
}

export function libraryEntryNeedsOptIn(
  entry: Pick<ApiLibraryEntry, "trust" | "opt_in_required" | "permissions_summary">,
): { community: boolean; dangerous: boolean } {
  return {
    community: entry.opt_in_required || entry.trust === "community",
    dangerous: hasDangerousLibraryPermissions(entry),
  }
}

export function filterLibraryEntries(
  entries: readonly ApiLibraryEntry[],
  query: string,
): ApiLibraryEntry[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...entries]
  const tokens = needle.split(/\s+/).filter(Boolean)
  return entries.filter((entry) => {
    const provenance = entry.review_provenance_valid ? "provenance valid" : "provenance invalid"
    const installability = entry.installable ? "installable" : `blocked ${entry.installable_reason}`
    const state = entry.installed ? "installed" : "available"
    const haystack = [
      entry.id,
      entry.version,
      entry.license,
      entry.trust,
      entry.review,
      provenance,
      installability,
      state,
      entry.permissions_summary,
    ]
      .join(" ")
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

export function formatLibraryProvenanceStatus(
  entry: Pick<ApiLibraryEntry, "review_provenance_valid" | "installable" | "installable_reason">,
): string {
  const provenance = entry.review_provenance_valid ? "provenance valid" : "provenance invalid"
  const installable = entry.installable
    ? "installable"
    : `blocked: ${entry.installable_reason || "not installable"}`
  return `${provenance} · ${installable}`
}

export function formatLibraryEntryLines(entry: ApiLibraryEntry): {
  header: string
  status: string
  permissions: string
} {
  const badges: string[] = []
  if (entry.installed) badges.push("[installed]")
  else if (entry.opt_in_required || entry.trust === "community") badges.push("[opt-in]")
  const header = `${entry.id}  v${entry.version}${badges.length > 0 ? `  ${badges.join(" ")}` : ""}`
  const trustLabel = `${entry.trust}${entry.opt_in_required ? " (opt-in)" : ""}`
  const status = `trust: ${trustLabel} · review: ${entry.review} · ${formatLibraryProvenanceStatus(entry)}`
  const permissions = `perms: ${entry.permissions_summary || "none"}`
  return { header, status, permissions }
}

export function formatLibraryEntryDetails(entry: ApiLibraryEntry): string {
  return [
    `ID: ${entry.id}`,
    `Version: ${entry.version}`,
    `License: ${entry.license || "unspecified"}`,
    `Trust tier: ${entry.trust}`,
    `Review: ${entry.review}`,
    `Review provenance valid: ${entry.review_provenance_valid ? "yes" : "no"}`,
    `Installable: ${entry.installable ? "yes" : `no (${entry.installable_reason || "not installable"})`}`,
    `Installed: ${entry.installed ? "yes [installed]" : "no"}`,
    `Community opt-in required: ${entry.opt_in_required || entry.trust === "community" ? "yes (--allow-community)" : "no"}`,
    `Dangerous permissions: ${hasDangerousLibraryPermissions(entry) ? "yes (--accept-dangerous)" : "no"}`,
    `Permissions summary: ${entry.permissions_summary || "none"}`,
  ].join("\n")
}

export function buildLibraryInstallCommand(id: string, options: LibraryInstallOptions): string {
  const flags: string[] = []
  if (options.allow_community) flags.push("--allow-community")
  if (options.accept_dangerous) flags.push("--accept-dangerous")
  if (options.update) flags.push("--update")
  return `/library install ${id}${flags.length > 0 ? ` ${flags.join(" ")}` : ""}`
}

export function formatLibraryInstallError(
  id: string,
  error: unknown,
  attempted: LibraryInstallOptions,
): { title: string; message: string } {
  const raw = error instanceof Error ? error.message : "could not install library plugin"
  const hints: string[] = []

  if (/community plugin|explicit opt-in|allow_community/i.test(raw) && !attempted.allow_community) {
    const nextCmd = buildLibraryInstallCommand(id, { ...attempted, allow_community: true })
    hints.push(`Requires explicit community opt-in (--allow-community). Re-run:\n${nextCmd}`)
  }
  if (/dangerous permissions|explicit acknowledgement|accept_dangerous/i.test(raw) && !attempted.accept_dangerous) {
    const nextCmd = buildLibraryInstallCommand(id, { ...attempted, accept_dangerous: true })
    hints.push(`Requires explicit dangerous-permission acknowledgement (--accept-dangerous). Re-run:\n${nextCmd}`)
  }
  if (/already exists|already linked|use --replace|--update/i.test(raw) && !attempted.update) {
    const nextCmd = buildLibraryInstallCommand(id, { ...attempted, update: true })
    hints.push(`An existing plugin link blocks installation. Re-run with --update to replace it:\n${nextCmd}`)
  }

  return {
    title: "Library install blocked",
    message: hints.length > 0 ? `${raw}\n\n${hints.join("\n\n")}` : raw,
  }
}

/** Compute the visible slice [start, end) keeping `selected` on screen within `budget` rows. */
export function libraryVisibleRange(
  entries: readonly ApiLibraryEntry[],
  selected: number,
  contentWidth: number,
  budget: number,
): { start: number; end: number } {
  if (entries.length === 0) return { start: 0, end: 0 }
  const safeSelected = Math.min(Math.max(0, selected), entries.length - 1)
  const usableBudget = Math.max(3, budget)
  const costs = entries.map((entry) => {
    const lines = formatLibraryEntryLines(entry)
    return (
      wrappedLineCount(lines.header, contentWidth) +
      wrappedLineCount(lines.status, contentWidth) +
      wrappedLineCount(lines.permissions, contentWidth)
    )
  })

  let start = safeSelected
  let end = safeSelected + 1
  let used = costs[safeSelected]!

  while (true) {
    let expanded = false
    if (end < entries.length && used + costs[end]! <= usableBudget) {
      used += costs[end]!
      end += 1
      expanded = true
    }
    if (start > 0 && used + costs[start - 1]! <= usableBudget) {
      start -= 1
      used += costs[start]!
      expanded = true
    }
    if (!expanded) break
  }

  return { start, end }
}
