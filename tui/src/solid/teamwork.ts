import type {
  ApiTeamworkBoardPost,
  ApiTeamworkIntegrateResponse,
  ApiTeamworkMember,
  ApiTeamworkRun,
  ApiTeamworkRunSnapshot,
  ApiTeamworkTask,
} from "../api-client"

export type TeamworkCommand =
  | { action: "status" }
  | { action: "cancel" }
  | { action: "launch"; skipInterview: boolean; prompt: string }

const SKIP_FLAGS = new Set(["--skip-interview", "--fast", "--no-interview"])

/** Parse canonical `/teamwork` slash syntax across TUI surfaces. */
export function parseTeamworkCommand(input: string): TeamworkCommand | null {
  const trimmed = input.trim()
  if (!/^\/teamwork(?:\s|$)/i.test(trimmed)) return null

  let rest = trimmed.slice("/teamwork".length).trim()
  if (!rest) {
    return { action: "launch", skipInterview: false, prompt: "" }
  }
  const lowered = rest.toLowerCase()
  if (lowered === "status") return { action: "status" }
  if (lowered === "cancel" || lowered === "stop") return { action: "cancel" }

  let skipInterview = false
  while (rest.length > 0) {
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest)
    if (!match) break
    const token = match[1]!.toLowerCase()
    if (!SKIP_FLAGS.has(token)) break
    skipInterview = true
    rest = (match[2] ?? "").trimStart()
  }

  return {
    action: "launch",
    skipInterview,
    prompt: rest.trim(),
  }
}

export function teamworkSessionTitle(prompt: string): string {
  const compact = prompt.replace(/\s+/g, " ").trim()
  if (!compact) return "Teamwork session"
  const prefix = "Teamwork · "
  const maxBody = 48
  const body = compact.length > maxBody ? `${compact.slice(0, maxBody - 1)}…` : compact
  return `${prefix}${body}`
}

export function isTeamworkTerminalStatus(status: string): boolean {
  return status === "completed" || status === "failed" || status === "cancelled"
}

export function isTeamworkActiveStatus(status: string): boolean {
  return (
    status === "interviewing"
    || status === "planning"
    || status === "running"
    || status === "verifying"
  )
}

function defaultPhaseLabel(status: string): string {
  switch (status) {
    case "interviewing":
      return "Interview"
    case "planning":
      return "Planning"
    case "running":
      return "Running"
    case "verifying":
      return "Verifying"
    case "completed":
      return "Completed"
    case "failed":
      return "Failed"
    case "cancelled":
      return "Cancelled"
    default:
      return status || "Unknown"
  }
}

export function teamworkPhaseBadge(run: ApiTeamworkRun): string {
  const label = run.phase_label.trim() || defaultPhaseLabel(run.status)
  if (isTeamworkTerminalStatus(run.status)) {
    return label
  }
  if (run.phase_total > 0 && run.phase_index > 0) {
    return `Phase ${run.phase_index}/${run.phase_total} · ${label}`
  }
  return label
}

export function teamworkStatusCue(snapshot: ApiTeamworkRunSnapshot | null | undefined): string | undefined {
  if (!snapshot) return undefined
  const { run } = snapshot
  if (!isTeamworkActiveStatus(run.status)) return undefined
  const label = run.phase_label.trim() || defaultPhaseLabel(run.status)
  if (run.phase_total > 0 && run.phase_index > 0) {
    return `Team: ${label} (${run.phase_index}/${run.phase_total})`
  }
  return `Team: ${label}`
}

export function teamworkStatusGlyph(status: string): string {
  switch (status) {
    case "working":
    case "running":
    case "planning":
    case "verifying":
    case "interviewing":
      return "◌"
    case "completed":
      return "●"
    case "failed":
      return "✖"
    case "cancelled":
    case "uncertain":
      return "▲"
    case "skipped":
      return "–"
    case "queued":
    case "waiting":
    default:
      return "○"
  }
}

export function teamworkCanIntegrate(snapshot: ApiTeamworkRunSnapshot): boolean {
  if (!isTeamworkTerminalStatus(snapshot.run.status)) return false
  return snapshot.members.some(
    (member) => member.role === "implementer" && Boolean(member.subagent_run_id),
  )
}

export function teamworkIntegrationReviewTarget(result: ApiTeamworkIntegrateResponse): string | undefined {
  for (const item of result.results) {
    const pending = item.proposals.find((proposal) => proposal.status === "pending")
    if (pending) return pending.id
  }
  return undefined
}

export function teamworkIntegrationSummary(result: ApiTeamworkIntegrateResponse): string {
  const proposals = result.total_proposals
  const conflicts = result.total_conflicts
  const counts = `${proposals} proposal${proposals === 1 ? "" : "s"} · ${conflicts} conflict${conflicts === 1 ? "" : "s"}`
  if (conflicts === 0) return counts
  const firstConflict = result.results.flatMap((entry) => entry.conflicts)[0]
  if (!firstConflict) return counts
  const detail = `${firstConflict.path}: ${firstConflict.reason}`.replace(/\s+/g, " ").trim()
  const short = detail.length > 100 ? `${detail.slice(0, 97)}…` : detail
  return `${counts} · ${short}`
}

export function formatTeamworkMemberLine(member: ApiTeamworkMember): string {
  const glyph = teamworkStatusGlyph(member.status)
  const model = member.provider && member.model
    ? `${member.provider}/${member.model}`
    : member.model || member.provider || ""
  const paths = member.owned_paths.length > 0 ? ` [${member.owned_paths.join(", ")}]` : ""
  const detail = member.error || member.activity || member.result_summary || ""
  const compactDetail = detail.replace(/\s+/g, " ").trim()
  const parts = [`${glyph} ${member.name} (${member.role})`, member.status]
  if (model) parts.push(model)
  const head = `${parts.join(" · ")}${paths}`
  return compactDetail ? `${head} — ${compactDetail}` : head
}

export function formatTeamworkTaskLine(
  task: ApiTeamworkTask,
  taskSeqById: ReadonlyMap<string, number>,
): string {
  const glyph = teamworkStatusGlyph(task.status)
  const assignee = task.assigned_member ? ` · ${task.assigned_member}` : ""
  const deps = task.depends_on.length > 0
    ? ` · after ${task.depends_on.map((id) => {
      const seq = taskSeqById.get(id)
      return seq !== undefined ? `#${seq}` : id.slice(0, 8)
    }).join(",")}`
    : ""
  const note = task.note?.trim() ? ` — ${task.note.replace(/\s+/g, " ").trim()}` : ""
  return `${glyph} #${task.seq} ${task.title} [${task.status}${assignee}]${deps}${note}`
}

export function formatTeamworkBoardLine(post: ApiTeamworkBoardPost): string {
  const refs = post.refs && post.refs.length > 0 ? ` (${post.refs.join(" ")})` : ""
  return `#${post.seq} [${post.kind}] ${post.author}: ${post.body}${refs}`
}
