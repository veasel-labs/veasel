/** @jsxImportSource @opentui/solid */
import type { ApiUniversalProject } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { openDialogSelect } from "../ui/dialog-select"

export type ProjectsDialogProps = {
  projects: ApiUniversalProject[]
  filter?: string
  onSelectProject: (project: ApiUniversalProject) => void
  onCancel?: () => void
}

function projectKindCategory(kind?: string): string {
  const normalized = (kind ?? "engineering").trim().toLowerCase()
  if (!normalized) return "Engineering"
  return normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

export function openProjectsDialog(
  dialog: ReturnType<typeof useDialog>,
  props: ProjectsDialogProps,
) {
  const filterText = (props.filter ?? "").trim().toLowerCase()
  const filtered = props.projects.filter((project) => {
    if (!filterText) return true
    return (
      project.name.toLowerCase().includes(filterText) ||
      project.id.toLowerCase().includes(filterText) ||
      (project.kind ?? "engineering").toLowerCase().includes(filterText)
    )
  })

  const options = filtered.map((project) => {
    const repoCount = project.repositories?.length ?? 0
    const repoLabel = repoCount === 0 ? "Non-Git" : `${repoCount} repo${repoCount === 1 ? "" : "s"}`
    const kind = project.kind ?? "engineering"
    const vis = project.public_visibility ?? "private"
    return {
      title: project.name,
      value: project.id || project.name,
      category: projectKindCategory(kind),
      description: `${vis} · ${project.social_enabled ? "social:on" : "social:off"} · ${project.target || project.directories?.[0] || "no dir"}`,
      footer: repoLabel,
      searchText: `${project.id} ${project.name} ${kind} ${vis} ${repoLabel}`,
    }
  })

  openDialogSelect(dialog, {
    title: "Projects",
    placeholder: "Filter engineering, creative, and research projects…",
    size: "large",
    options,
    onSelect: (option) => {
      const selected = props.projects.find((p) => (p.id || p.name) === option.value)
      if (selected) props.onSelectProject(selected)
    },
    onCancel: props.onCancel,
  })
}
