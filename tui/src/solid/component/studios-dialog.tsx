/** @jsxImportSource @opentui/solid */
import type { ApiPerson, ApiPersonSession, ApiStudioProfile } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { DialogSelect, openDialogSelect } from "../ui/dialog-select"

export type StudiosDialogProps = {
  studios: ApiStudioProfile[]
  people: ApiPerson[]
  sessions: ApiPersonSession[]
  onToggleStudio: (studio: ApiStudioProfile) => void
  onStartPerson: (person: ApiPerson) => void
  onConfigurePeople?: () => void
  onEditPerson?: (person: ApiPerson) => void
  onCancel?: () => void
}

export function openStudiosDialog(
  dialog: ReturnType<typeof useDialog>,
  props: StudiosDialogProps,
) {
  const activeByPerson = new Map<string, ApiPersonSession>()
  for (const session of props.sessions) {
    if (session.status === "running" || session.status === "launching") {
      activeByPerson.set(session.person_id, session)
    }
  }

  const actionOptions = props.onConfigurePeople
    ? [
        {
          title: "+ Create / Configure People…",
          value: "__configure_people__",
          category: "Actions",
          description: "Open in-app Person editor (harness, flags, provider, skills, MCP, avatar, bindings)",
          searchText: "create configure edit people person harness agy",
        },
      ]
    : []

  const studioOptions = props.studios.map((studio) => {
    const badge = studio.enabled ? "[enabled]" : "[disabled]"
    const surfaces = studio.surfaces.length > 0 ? ` · surfaces: ${studio.surfaces.join(", ")}` : ""
    return {
      title: `${badge} ${studio.name}`,
      value: `studio:${studio.id}`,
      category: "Studios",
      description: `${studio.description}${surfaces}`,
      searchText: `${studio.id} ${studio.name} ${studio.description} ${studio.surfaces.join(" ")}`,
    }
  })

  const peopleOptions = props.people
    .filter((person) => !person.archived)
    .map((person) => {
      const live = activeByPerson.get(person.id)
      const state = live ? `[${live.status}]` : "[idle]"
      const runner = person.harness && person.harness !== "veasel"
        ? `${person.harness}${person.preferred_provider ? ` · ${person.preferred_provider}` : ""}`
        : (person.preferred_provider || "default runner")
      return {
        title: `${state} ${person.name} (${person.role})`,
        value: `person:${person.id}`,
        category: "People",
        description: live
          ? `Active via ${live.provider || "default"} · ${person.goal}`
          : `${runner} · ${person.goal}`,
        footer: person.studio_bindings?.length ? person.studio_bindings.join(",") : undefined,
        searchText: `${person.id} ${person.name} ${person.role} ${runner} ${person.goal} ${(person.studio_bindings ?? []).join(" ")}`,
      }
    })

  openDialogSelect(dialog, {
    title: "Studios & People",
    placeholder: "Filter studios or collaborators…",
    size: "large",
    footer: "Enter toggles studio or opens person actions · Esc closes",
    dismissOnSelect: false,
    options: [...actionOptions, ...studioOptions, ...peopleOptions],
    onSelect: (option) => {
      if (option.value === "__configure_people__") {
        props.onConfigurePeople?.()
        return
      }
      if (option.value.startsWith("studio:")) {
        const id = option.value.slice("studio:".length)
        const studio = props.studios.find((item) => item.id === id)
        if (studio) props.onToggleStudio(studio)
        return
      }
      if (option.value.startsWith("person:")) {
        const id = option.value.slice("person:".length)
        const person = props.people.find((item) => item.id === id)
        if (!person) return
        if (!props.onEditPerson) {
          props.onStartPerson(person)
          return
        }
        const runner = person.harness && person.harness !== "veasel"
          ? `${person.harness}${person.preferred_provider ? ` · ${person.preferred_provider}` : ""}`
          : (person.preferred_provider || "default runner")
        dialog.push(
          () => (
            <DialogSelect
              title={person.name}
              placeholder="Choose action…"
              footer="Enter selects · Esc back"
              dismissOnSelect={false}
              options={[
                {
                  title: "Start session",
                  value: "start",
                  description: `Launch via ${runner}`,
                },
                {
                  title: "Configure person",
                  value: "configure",
                  description: "Edit harness, provider, skills, MCP, and bindings",
                },
              ]}
              onSelect={(action) => {
                dialog.pop()
                if (action.value === "start") props.onStartPerson(person)
                else if (action.value === "configure") props.onEditPerson?.(person)
              }}
            />
          ),
          { size: "medium" },
        )
      }
    },
    onCancel: props.onCancel,
  })
}
