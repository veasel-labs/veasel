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
    const repoLabel = repoCount === 0 ? "0 repos · Non-Git" : `${repoCount} repo${repoCount === 1 ? "" : "s"}`
    const kind = project.kind ?? "engineering"
    const vis = project.public_visibility ?? "private"
    return {
      title: `[${kind}] ${project.name}`,
      value: project.id || project.name,
      category: `Projects (${repoLabel})`,
      description: `${vis} · ${project.social_enabled ? "social:on" : "social:off"} · ${project.target || project.directories?.[0] || "no dir"}`,
      searchText: `${project.id} ${project.name} ${kind} ${vis} ${repoLabel}`,
    }
  })

  openDialogSelect(dialog, {
    title: "Unified Projects",
    placeholder: "Filter engineering, creative, and research projects…",
    options,
    onSelect: (option) => {
      const selected = props.projects.find((p) => (p.id || p.name) === option.value)
      if (selected) props.onSelectProject(selected)
    },
    onCancel: props.onCancel,
  })
}
