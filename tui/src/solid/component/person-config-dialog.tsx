/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, onMount, type Accessor, type Setter } from "solid-js"
import { useKeyboard } from "@opentui/solid"
import type { KeyEvent } from "@opentui/core"
import type {
  ApiCliProvider,
  ApiConfiguredMcpServer,
  ApiDiscoveredSkill,
  ApiPerson,
  ApiPersonCreateInput,
  ApiPersonSession,
  ApiPersonUpdateInput,
  ApiPersonWriteOptions,
  ApiSession,
  ApiSkillsCatalog,
  ApiStartPersonInput,
  ApiStudioProfile,
  ApiUniversalProject,
  ModelSettingsView,
  PersonAvatar,
  PersonHarnessId,
  PersonPermissionMode,
} from "../../api-client"
import {
  PERSON_HARNESS_CATALOG,
  formatLocalCliBadge,
  formatReasoningEffortLabel,
  mergeProvidersWithLocalCli,
  normalizeReasoningEffort,
  resolveFallbackModelsForHarness,
  resolveSupportedEfforts,
  safeModelCatalogText,
  type ModelCatalogEntry,
} from "../../model-providers"
import { effortOptions } from "./effort-dialog"
import { DialogHeader, DialogLayout, type DialogHost } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useSolidTheme } from "../theme"
import { ProviderSettingsDialog } from "./provider-settings-dialog"

export const PERSON_ROLE_PRESETS = [
  "architect",
  "implementer",
  "reviewer",
  "explorer",
  "security",
  "director",
  "keeper",
] as const

export const PERSON_PERMISSION_MODES: Array<{
  id: PersonPermissionMode
  title: string
  description: string
}> = [
  { id: "ask", title: "ask", description: "Prompt before file edits, shell commands, and MCP writes" },
  { id: "accept-edits", title: "accept-edits", description: "Auto-approve workspace edits; ask for shell/MCP" },
  { id: "plan", title: "plan", description: "Read-only planning mode" },
  { id: "bypass", title: "bypass", description: "Autonomous execution (requires explicit confirmation)" },
]

export const PERSON_ISOLATION_MODES: Array<{
  id: "inherited" | "worktree" | "session"
  description: string
}> = [
  { id: "inherited", description: "Run directly in the selected project workspace" },
  { id: "worktree", description: "Isolate edits inside a dedicated Git worktree" },
  { id: "session", description: "Run in a session-scoped context" },
]

export const PERSON_CHARACTER_PRESETS = ["scout", "maker", "scholar", "keeper"] as const
export const PERSON_SPRITE_PRESETS = ["architect", "implementer", "reviewer", "security", "director", "custom"] as const
export const PERSON_OUTFIT_PRESETS = ["hearth-robe", "tinker-apron", "sentinel-plate", "studio-jacket"] as const
export const PERSON_HAT_PRESETS = ["none", "goggles", "hood", "beret", "helm"] as const
export const PERSON_ACCESSORY_PRESETS = ["crystal", "wrench", "lantern", "quill", "mic", "none"] as const
export const STANDARD_STUDIO_IDS = [
  "engineering-village",
  "guild-studio",
  "refinery-forge",
  "creative-studio",
] as const

export type PersonConfigApi = {
  listPeople: (workspace?: string) => Promise<{ ok: boolean; people: ApiPerson[] }>
  createPerson: (
    person: ApiPersonCreateInput,
    options?: ApiPersonWriteOptions,
  ) => Promise<{ ok: boolean; person: ApiPerson }>
  updatePerson: (
    personId: string,
    person: ApiPersonUpdateInput,
    options?: ApiPersonWriteOptions,
  ) => Promise<{ ok: boolean; person: ApiPerson }>
  archivePerson: (personId: string, workspace?: string) => Promise<{ ok: boolean; person: ApiPerson }>
  restorePerson: (personId: string, workspace?: string) => Promise<{ ok: boolean; person: ApiPerson }>
  startPersonSession: (
    personId: string,
    input?: ApiStartPersonInput,
  ) => Promise<{ ok: boolean; session: ApiPersonSession; veasel_session?: ApiSession }>
  getModelSettings: () => Promise<ModelSettingsView>
  listCliProviders: () => Promise<ApiCliProvider[]>
  listModels: (provider?: string) => Promise<{ provider: string; models: ModelCatalogEntry[] }>
  listSkills: (directory?: string) => Promise<ApiSkillsCatalog>
  listMcpServers: (directory?: string) => Promise<{ servers: ApiConfiguredMcpServer[] }>
  listStudios: (workspace?: string) => Promise<{ ok: boolean; studios: ApiStudioProfile[] }>
  listProjects: (workspace?: string) => Promise<{ ok: boolean; projects: ApiUniversalProject[] }>
}

export type PersonConfigDialogProps = {
  api: PersonConfigApi
  workspace: string
  /** Open directly into editing an existing Person; omit to open the People hub. */
  initialPerson?: ApiPerson
  onStartSession?: (
    person: ApiPerson,
    result: { session: ApiPersonSession; veasel_session?: ApiSession },
  ) => void
  onSaved?: (person: ApiPerson, created: boolean) => void
  onToast?: (kind: "success" | "info" | "error", message: string, title?: string) => void
  onCancel?: () => void
}

export function slugifyPersonId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64)
  if (!cleaned) return "collaborator"
  return /^[a-z0-9]/.test(cleaned) ? cleaned : `p-${cleaned.slice(0, 62)}`
}

/** Parse discrete CLI flags safely from a space- or comma-separated string. */
export function parseCliFlagsInput(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const args: string[] = []
  const matcher = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s,]+)/g
  for (const match of trimmed.matchAll(matcher)) {
    const token = (match[1] ?? match[2] ?? match[3] ?? "").replace(/\\(["'\\])/g, "$1").trim()
    if (token) args.push(token)
    if (args.length >= 32) break
  }
  return args
}

export function parseCsvList(raw: string): string[] {
  const seen = new Set<string>()
  const items: string[] = []
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    items.push(trimmed)
  }
  return items
}

export function createDefaultPersonDraft(seed: Partial<ApiPerson> = {}): ApiPerson {
  const name = seed.name?.trim() || "New Collaborator"
  const id = seed.id?.trim() || slugifyPersonId(name)
  return {
    spec: "agent-toolkit/person@1",
    id,
    name,
    role: seed.role?.trim() || "implementer",
    goal: seed.goal?.trim() || "Collaborate cleanly on workspace tasks",
    notes: seed.notes,
    archived: seed.archived ?? false,
    definition_id: seed.definition_id,
    avatar: {
      character: "scout",
      accent: "#4FD1C5",
      sprite: "implementer",
      outfit: "hearth-robe",
      hat: "none",
      accessory: "crystal",
      ...seed.avatar,
    },
    harness: seed.harness ?? "veasel",
    custom_command: seed.custom_command,
    cli_flags: seed.cli_flags ?? [],
    system_prompt: seed.system_prompt,
    preferred_provider: seed.preferred_provider ?? "",
    preferred_model: seed.preferred_model ?? "",
    reasoning_effort: seed.reasoning_effort ?? "",
    permission_mode: seed.permission_mode ?? "ask",
    permissions: seed.permissions ?? {},
    capabilities: seed.capabilities ?? [],
    skills: seed.skills ?? [],
    mcp_servers: seed.mcp_servers ?? [],
    isolation: seed.isolation ?? "inherited",
    budget: seed.budget,
    studio_bindings: seed.studio_bindings ?? [],
    project_bindings: seed.project_bindings ?? [],
  }
}

function clip(value: string | undefined, max = 52): string {
  if (!value) return "(none)"
  const single = value.replace(/\s+/g, " ").trim()
  if (!single) return "(none)"
  return single.length <= max ? single : `${single.slice(0, max - 1)}…`
}

function formatBudgetSummary(person: ApiPerson): string {
  const b = person.budget
  if (!b) return "(default runtime budget)"
  const parts: string[] = []
  if (typeof b.max_tokens === "number") parts.push(`${b.max_tokens} tok`)
  if (typeof b.max_cost_usd === "number") parts.push(`$${b.max_cost_usd}`)
  if (typeof b.max_seconds === "number") parts.push(`${b.max_seconds}s`)
  return parts.length > 0 ? parts.join(" · ") : "(default runtime budget)"
}

export function buildPersonFieldOptions(
  person: ApiPerson,
  isNew: boolean,
): DialogSelectOption<string>[] {
  const avatar: PersonAvatar = person.avatar ?? {}
  const perms = person.permissions ?? {}
  const harness = person.harness || "veasel"
  const options: DialogSelectOption<string>[] = []

  if (isNew) {
    options.push({
      title: "✓ Create Person (persist now)",
      value: "action:create",
      category: "Actions",
      description: `POST /v1/people as "${person.id}" (${person.role})`,
      searchText: "create save persist person new",
    })
  } else {
    options.push(
      {
        title: "▶ Start Session",
        value: "action:start",
        category: "Actions",
        description: `Launch via ${harness}${person.preferred_provider ? ` · ${person.preferred_provider}` : ""}${person.preferred_model ? `/${person.preferred_model}` : ""}${person.reasoning_effort ? ` · effort: ${person.reasoning_effort}` : ""}`,
        searchText: "start launch run session",
      },
      {
        title: person.archived ? "↺ Restore Person" : "⊗ Archive Person",
        value: "action:archive",
        category: "Actions",
        description: person.archived
          ? "Restore archived Person to active roster"
          : "Archive Person (keeps file & config)",
        searchText: person.archived ? "restore unarchive" : "archive disable",
      },
    )
  }

  options.push(
    {
      title: `Name: ${person.name}`,
      value: "field:name",
      category: "Identity",
      description: `id: ${person.id}`,
      searchText: `name ${person.name} ${person.id}`,
    },
    ...(isNew
      ? [
          {
            title: `ID: ${person.id}`,
            value: "field:id",
            category: "Identity",
            description: "Slug identifier (^[a-z0-9][a-z0-9_-]*$)",
            searchText: `id slug ${person.id}`,
          },
        ]
      : []),
    {
      title: `Role: ${person.role}`,
      value: "field:role",
      category: "Identity",
      description: "Primary role for Teamwork & World NPC station",
      searchText: `role ${person.role}`,
    },
    {
      title: `Goal: ${clip(person.goal, 42)}`,
      value: "field:goal",
      category: "Identity",
      description: clip(person.goal, 80),
      searchText: `goal ${person.goal}`,
    },
    {
      title: `Notes: ${clip(person.notes, 42)}`,
      value: "field:notes",
      category: "Identity",
      description: person.notes ? clip(person.notes, 80) : "Optional collaborator notes",
      searchText: `notes ${person.notes ?? ""}`,
    },
    {
      title: `Harness: ${harness}`,
      value: "field:harness",
      category: "Harness & Model",
      description: "veasel, claude-code, codex, opencode, agy, copilot-cli, cursor-agent, muse, custom…",
      searchText: `harness runner cli ${harness} agy copilot cursor`,
    },
    {
      title: `Custom Command: ${person.custom_command || "(none)"}`,
      value: "field:custom_command",
      category: "Harness & Model",
      description: harness === "custom" ? "Required executable for custom harness" : "Argv executable when harness = custom",
      searchText: `custom command binary ${person.custom_command ?? ""}`,
    },
    {
      title: `CLI Flags: ${(person.cli_flags ?? []).length > 0 ? (person.cli_flags ?? []).join(" ") : "(none)"}`,
      value: "field:cli_flags",
      category: "Harness & Model",
      description: "Discrete argv flags (max 32)",
      searchText: `cli flags args ${(person.cli_flags ?? []).join(" ")}`,
    },
    {
      title: `System Prompt: ${clip(person.system_prompt, 36)}`,
      value: "field:system_prompt",
      category: "Harness & Model",
      description: person.system_prompt ? `${person.system_prompt.length} chars` : "Optional custom instructions",
      searchText: `system prompt instructions ${person.system_prompt ?? ""}`,
    },
    {
      title: `Provider: ${person.preferred_provider || "(default)"}`,
      value: "field:provider",
      category: "Harness & Model",
      description: "Pick from 200+ HTTP AI providers or installed CLI harnesses",
      searchText: `preferred provider ${person.preferred_provider ?? ""}`,
    },
    {
      title: `Model: ${person.preferred_model || "(default)"}`,
      value: "field:model",
      category: "Harness & Model",
      description: "Live model discovery from /v1/config/models or manual entry",
      searchText: `preferred model ${person.preferred_model ?? ""}`,
    },
    {
      title: `Reasoning Effort: ${person.reasoning_effort ? formatReasoningEffortLabel(person.reasoning_effort) : "(default)"}`,
      value: "field:reasoning_effort",
      category: "Harness & Model",
      description: "Per-person reasoning effort (default | none | minimal | low | medium | high | xhigh | max)",
      searchText: `reasoning effort thinking ${person.reasoning_effort ?? "default"}`,
    },
    {
      title: `Permission Mode: ${person.permission_mode || "ask"}`,
      value: "field:permission_mode",
      category: "Permissions & Isolation",
      description: "ask | accept-edits | plan | bypass",
      searchText: `permission mode ${person.permission_mode ?? "ask"}`,
    },
    {
      title: `Allow Tools: ${(perms.allow_tools ?? []).join(", ") || "(all allowed by mode)"}`,
      value: "field:allow_tools",
      category: "Permissions & Isolation",
      description: "Comma-separated tool patterns",
      searchText: `allow tools ${(perms.allow_tools ?? []).join(" ")}`,
    },
    {
      title: `Deny Tools: ${(perms.deny_tools ?? []).join(", ") || "(none)"}`,
      value: "field:deny_tools",
      category: "Permissions & Isolation",
      description: "Comma-separated denied tool patterns (fail-closed)",
      searchText: `deny tools ${(perms.deny_tools ?? []).join(" ")}`,
    },
    {
      title: `Auto-Edit: ${perms.allow_auto_edit ? "enabled" : "disabled"}`,
      value: "field:allow_auto_edit",
      category: "Permissions & Isolation",
      description: "Enter toggles per-Person allow_auto_edit",
      searchText: "allow auto edit permissions",
    },
    {
      title: `Autonomous: ${perms.allow_autonomous ? "enabled" : "disabled"}`,
      value: "field:allow_autonomous",
      category: "Permissions & Isolation",
      description: "Enter toggles per-Person allow_autonomous",
      searchText: "allow autonomous permissions",
    },
    {
      title: `Isolation: ${person.isolation || "inherited"}`,
      value: "field:isolation",
      category: "Permissions & Isolation",
      description: "inherited | worktree | session",
      searchText: `isolation worktree ${person.isolation ?? "inherited"}`,
    },
    {
      title: `Skills (${(person.skills ?? []).length}): ${(person.skills ?? []).slice(0, 3).join(", ") || "(none)"}`,
      value: "field:skills",
      category: "Capabilities, Skills & MCP",
      description: "Toggle discovered skills from /v1/skills or add manually",
      searchText: `skills ${(person.skills ?? []).join(" ")}`,
    },
    {
      title: `MCP Servers (${(person.mcp_servers ?? []).length}): ${(person.mcp_servers ?? []).slice(0, 3).join(", ") || "(none)"}`,
      value: "field:mcp_servers",
      category: "Capabilities, Skills & MCP",
      description: "Toggle configured MCP servers from /v1/mcp-servers or add manually",
      searchText: `mcp servers ${(person.mcp_servers ?? []).join(" ")}`,
    },
    {
      title: `Capabilities (${(person.capabilities ?? []).length}): ${(person.capabilities ?? []).join(", ") || "(none)"}`,
      value: "field:capabilities",
      category: "Capabilities, Skills & MCP",
      description: "Comma-separated capability tags",
      searchText: `capabilities ${(person.capabilities ?? []).join(" ")}`,
    },
    {
      title: `Budget: ${formatBudgetSummary(person)}`,
      value: "field:budget",
      category: "Budget",
      description: "Configure max_tokens, max_cost_usd, and max_seconds",
      searchText: "budget tokens cost seconds limit",
    },
    {
      title: `NPC Sprite: ${avatar.sprite || "architect"} (${avatar.character || "scout"} · ${avatar.accent || "#4FD1C5"})`,
      value: "field:avatar_sprite",
      category: "Avatar & World NPC",
      description: "Configure sprite, character archetype, and accent color",
      searchText: `avatar sprite character accent ${avatar.sprite ?? ""} ${avatar.character ?? ""}`,
    },
    {
      title: `NPC Gear: outfit=${avatar.outfit || "hearth-robe"} · hat=${avatar.hat || "none"} · acc=${avatar.accessory || "crystal"}`,
      value: "field:avatar_gear",
      category: "Avatar & World NPC",
      description: "Customize HD-2D NPC outfit, hat, and held accessory",
      searchText: `outfit hat accessory ${avatar.outfit ?? ""} ${avatar.hat ?? ""} ${avatar.accessory ?? ""}`,
    },
    {
      title: `Studio Bindings (${(person.studio_bindings ?? []).length}): ${(person.studio_bindings ?? []).join(", ") || "(none)"}`,
      value: "field:studio_bindings",
      category: "Bindings",
      description: "Assign Person to World rooms / Studio profiles",
      searchText: `studio bindings ${(person.studio_bindings ?? []).join(" ")}`,
    },
    {
      title: `Project Bindings (${(person.project_bindings ?? []).length}): ${(person.project_bindings ?? []).join(", ") || "(none)"}`,
      value: "field:project_bindings",
      category: "Bindings",
      description: "Assign Person to Veasel projects",
      searchText: `project bindings ${(person.project_bindings ?? []).join(" ")}`,
    },
  )

  return options
}

function MultiToggleSelect(props: {
  dialog: DialogHost
  title: string
  placeholder: string
  available: Array<{ value: string; description: string }>
  selected: Accessor<string[]>
  setSelected: Setter<string[]>
  allowManual?: boolean
  onSave: (selected: string[]) => void
}) {
  const { selected, setSelected } = props
  const options = createMemo((): DialogSelectOption<string>[] => {
    const current = selected()
    const known = new Set(props.available.map((item) => item.value))
    const extras = current
      .filter((item) => !known.has(item))
      .map((item) => ({ value: item, description: "Configured on Person" }))
    const allItems = [...props.available, ...extras]
    return [
      {
        title: "✓ Done",
        value: "__done__",
        category: "Actions",
        description: `Save ${current.length} selected item(s)`,
      },
      ...(props.allowManual
        ? [
            {
              title: "+ Add custom entry…",
              value: "__add__",
              category: "Actions",
              description: "Type a custom ID/key",
            },
          ]
        : []),
      ...allItems.map((item) => {
        const on = current.includes(item.value)
        return {
          title: `${on ? "[x]" : "[ ]"} ${item.value}`,
          value: `item:${item.value}`,
          category: "Items (Enter toggles)",
          description: item.description,
          searchText: `${item.value} ${item.description}`,
        }
      }),
    ]
  })

  const toggleItemValue = (value: string) => {
    setSelected((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]))
  }

  return (
    <DialogSelect
      title={props.title}
      placeholder={props.placeholder}
      footer="Space/Enter toggles · Ctrl+S saves · Esc cancels"
      dismissOnSelect={false}
      options={options()}
      onKey={(key, ctx) => {
        if (key.ctrl && !key.meta && key.name === "s") {
          key.preventDefault()
          props.dialog.pop()
          props.onSave(selected())
          return true
        }
        if ((key.name === "space" || key.name === " ") && !key.ctrl && !key.meta && ctx.query.trim() === "") {
          const active = ctx.active
          if (active && active.value.startsWith("item:")) {
            key.preventDefault()
            toggleItemValue(active.value.slice("item:".length))
            queueMicrotask(() => ctx.clearInput())
            return true
          }
        }
      }}
      onSelect={(opt) => {
        if (opt.value === "__done__") {
          props.dialog.pop()
          props.onSave(selected())
          return
        }
        if (opt.value === "__add__") {
          props.dialog.push(() => (
            <DialogPrompt
              title={`Add · ${props.title}`}
              placeholder="identifier"
              confirmLabel="Add"
              stacked={true}
              onConfirm={(val) => {
                const trimmed = val.trim()
                if (trimmed && !selected().includes(trimmed)) {
                  setSelected((prev) => [...prev, trimmed])
                }
                props.dialog.pop()
                return false
              }}
            />
          ))
          return
        }
        if (opt.value.startsWith("item:")) {
          toggleItemValue(opt.value.slice("item:".length))
        }
      }}
    />
  )
}

function StackedAlert(props: { dialog: DialogHost; title: string; message: string }) {
  const colors = useSolidTheme()
  useKeyboard((key: KeyEvent) => {
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault()
      props.dialog.pop()
    }
  })
  return (
    <DialogLayout
      header={<DialogHeader title={props.title} hint="Enter · Esc" />}
      footer={
        <box flexDirection="row" justifyContent="flex-end">
          <box
            paddingLeft={2}
            paddingRight={2}
            backgroundColor={colors.inputFocusBg}
            onMouseUp={() => props.dialog.pop()}
          >
            <text fg={colors.brand}>ok</text>
          </box>
        </box>
      }
    >
      <text fg={colors.muted}>{props.message}</text>
    </DialogLayout>
  )
}

function PersonEditorDialog(props: {
  dialog: DialogHost
  config: PersonConfigDialogProps
  person: Accessor<ApiPerson>
  setPerson: Setter<ApiPerson>
  isNew: Accessor<boolean>
  setIsNew: Setter<boolean>
  bypassConfirmed: Accessor<boolean>
  setBypassConfirmed: Setter<boolean>
  saving: Accessor<boolean>
  setSaving: Setter<boolean>
  lastField: Accessor<string | undefined>
  setLastField: Setter<string | undefined>
  onUpdatedInHub?: (person: ApiPerson) => void
}) {
  const person = props.person
  const setPerson = props.setPerson
  const isNew = props.isNew
  const setIsNew = props.setIsNew
  const saving = props.saving
  const setSaving = props.setSaving

  const notify = (kind: "success" | "info" | "error", message: string) => {
    props.config.onToast?.(kind, message, "People")
  }

  const pushAlert = (title: string, message: string) => {
    props.dialog.push(() => <StackedAlert dialog={props.dialog} title={title} message={message} />)
  }

  const writeOptionsFor = (candidate: ApiPerson, explicitConfirmBypass = false): ApiPersonWriteOptions => {
    const confirmBypass =
      candidate.permission_mode === "bypass" && (explicitConfirmBypass || props.bypassConfirmed())
    return {
      workspace: props.config.workspace,
      ...(confirmBypass ? { confirm_bypass: true } : {}),
    }
  }

  const persistChange = (
    candidate: ApiPerson,
    successLabel: string,
    explicitConfirmBypass = false,
  ) => {
    if (candidate.permission_mode !== "bypass") {
      props.setBypassConfirmed(false)
    } else if (explicitConfirmBypass) {
      props.setBypassConfirmed(true)
    }
    if (isNew()) {
      setPerson(candidate)
      return
    }
    if (saving()) return
    setSaving(true)
    void (async () => {
      try {
        const res = await props.config.api.updatePerson(
          candidate.id,
          candidate,
          writeOptionsFor(candidate, explicitConfirmBypass),
        )
        setPerson(res.person)
        notify("success", `${res.person.name} · ${successLabel}`)
        props.config.onSaved?.(res.person, false)
        props.onUpdatedInHub?.(res.person)
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Could not update Person"
        notify("error", msg)
        pushAlert("Could not update Person", msg)
      } finally {
        setSaving(false)
      }
    })()
  }

  const pushPrompt = (opts: {
    title: string
    description?: string
    value?: string
    placeholder?: string
    confirmLabel?: string
    onSubmit: (value: string) => boolean | void
  }) => {
    props.dialog.push(() => (
      <DialogPrompt
        title={opts.title}
        description={opts.description}
        value={opts.value}
        placeholder={opts.placeholder}
        confirmLabel={opts.confirmLabel ?? "Save"}
        stacked={true}
        onConfirm={(val) => {
          if (opts.onSubmit(val) === false) return false
          props.dialog.pop()
          return false
        }}
      />
    ))
  }

  const pushMultiToggle = (opts: {
    title: string
    placeholder: string
    available: Array<{ value: string; description: string }>
    initialSelected: string[]
    allowManual?: boolean
    onSave: (selected: string[]) => void
  }) => {
    const [selected, setSelected] = createSignal<string[]>([...opts.initialSelected])
    props.dialog.push(
      () => (
        <MultiToggleSelect
          dialog={props.dialog}
          title={opts.title}
          placeholder={opts.placeholder}
          available={opts.available}
          selected={selected}
          setSelected={setSelected}
          allowManual={opts.allowManual}
          onSave={opts.onSave}
        />
      ),
      { size: "large" },
    )
  }

  const options = createMemo(() => buildPersonFieldOptions(person(), isNew()))

  return (
    <DialogSelect
      title={
        isNew()
          ? `New Person · ${person().name}${saving() ? " (saving…)" : ""}`
          : `Configure Person · ${person().name}${saving() ? " (saving…)" : ""}`
      }
      placeholder="Filter fields or actions…"
      footer={isNew() ? "Draft · Select Create Person to persist live" : "Changes persist live via /v1/people · Esc returns"}
      current={props.lastField()}
      dismissOnSelect={false}
      options={options()}
      onSelect={(option) => {
        props.setLastField(option.value)
        const current = person()
        switch (option.value) {
          case "action:create": {
            if (saving()) return
            const submitCreate = (explicitConfirmBypass = false) => {
              setSaving(true)
              void (async () => {
                try {
                  const res = await props.config.api.createPerson(
                    current,
                    writeOptionsFor(current, explicitConfirmBypass),
                  )
                  setPerson(res.person)
                  setIsNew(false)
                  notify("success", `Created ${res.person.name} (${res.person.id})`)
                  props.config.onSaved?.(res.person, true)
                  props.onUpdatedInHub?.(res.person)
                } catch (error) {
                  const msg = error instanceof Error ? error.message : "Could not create Person"
                  notify("error", msg)
                  pushAlert("Could not create Person", msg)
                } finally {
                  setSaving(false)
                }
              })()
            }
            if (current.permission_mode === "bypass" && !props.bypassConfirmed()) {
              props.dialog.push(() => (
                <DialogSelect
                  title="Confirm bypass mode?"
                  dismissOnSelect={false}
                  options={[
                    { title: "Cancel", value: "cancel", description: "Review permission mode first" },
                    {
                      title: "Confirm bypass & create",
                      value: "confirm",
                      description: "Persist Person with bypass permissions (confirm_bypass: true)",
                    },
                  ]}
                  onSelect={(confirmOpt) => {
                    props.dialog.pop()
                    if (confirmOpt.value === "confirm") {
                      props.setBypassConfirmed(true)
                      submitCreate(true)
                    }
                  }}
                />
              ), { size: "large" })
              return
            }
            submitCreate()
            return
          }
          case "action:start": {
            void (async () => {
              try {
                const res = await props.config.api.startPersonSession(current.id, {
                  workspace: props.config.workspace,
                  provider: current.preferred_provider || undefined,
                  model: current.preferred_model || undefined,
                  reasoning_effort: current.reasoning_effort || undefined,
                  harness: current.harness || undefined,
                  custom_command: current.custom_command || undefined,
                  cli_flags: current.cli_flags?.length ? current.cli_flags : undefined,
                  system_prompt: current.system_prompt || undefined,
                  permission_mode: current.permission_mode || undefined,
                  confirm_bypass: current.permission_mode === "bypass" ? true : undefined,
                })
                notify("success", `Started ${current.name} (${res.session.status})`)
                props.dialog.clear()
                props.config.onStartSession?.(current, res)
              } catch (error) {
                const msg = error instanceof Error ? error.message : "Failed to start Person session"
                notify("error", msg)
                pushAlert("Failed to start Person session", msg)
              }
            })()
            return
          }
          case "action:archive": {
            if (saving()) return
            setSaving(true)
            void (async () => {
              try {
                const res = current.archived
                  ? await props.config.api.restorePerson(current.id, props.config.workspace)
                  : await props.config.api.archivePerson(current.id, props.config.workspace)
                setPerson(res.person)
                notify("success", `${res.person.name} ${res.person.archived ? "archived" : "restored"}`)
                props.config.onSaved?.(res.person, false)
                props.onUpdatedInHub?.(res.person)
              } catch (error) {
                const msg = error instanceof Error ? error.message : "Could not update archive status"
                notify("error", msg)
                pushAlert("Could not update archive status", msg)
              } finally {
                setSaving(false)
              }
            })()
            return
          }
          case "field:name": {
            pushPrompt({
              title: "Person Name",
              value: current.name,
              onSubmit: (val) => {
                const name = val.trim()
                if (!name) return false
                persistChange(
                  {
                    ...current,
                    name,
                    ...(isNew() ? { id: slugifyPersonId(name) } : {}),
                  },
                  "name updated",
                )
              },
            })
            return
          }
          case "field:id": {
            pushPrompt({
              title: "Person ID",
              description: "Lowercase alphanumeric, hyphens, underscores (max 64 chars).",
              value: current.id,
              onSubmit: (val) => {
                const id = slugifyPersonId(val)
                setPerson({ ...current, id })
              },
            })
            return
          }
          case "field:role": {
            props.dialog.push(() => (
              <DialogSelect
                title="Select Role"
                current={current.role}
                dismissOnSelect={false}
                options={[
                  ...PERSON_ROLE_PRESETS.map((role) => ({
                    title: role,
                    value: role,
                    description: `Assign "${role}" role`,
                  })),
                  {
                    title: "Custom role…",
                    value: "__custom__",
                    description: "Enter a custom lowercase role slug",
                  },
                ]}
                onSelect={(opt) => {
                  if (opt.value === "__custom__") {
                    pushPrompt({
                      title: "Custom Role",
                      value: current.role,
                      onSubmit: (val) => {
                        const role = slugifyPersonId(val)
                        if (!role) return false
                        props.dialog.pop()
                        persistChange({ ...current, role }, `role -> ${role}`)
                      },
                    })
                    return
                  }
                  props.dialog.pop()
                  persistChange({ ...current, role: opt.value }, `role -> ${opt.value}`)
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:goal": {
            pushPrompt({
              title: "Person Goal",
              value: current.goal,
              onSubmit: (val) => {
                const goal = val.trim()
                if (!goal) return false
                persistChange({ ...current, goal }, "goal updated")
              },
            })
            return
          }
          case "field:notes": {
            pushPrompt({
              title: "Notes",
              description: "Optional collaborator notes (no secrets/API keys).",
              value: current.notes ?? "",
              onSubmit: (val) => {
                const notes = val.trim() || undefined
                persistChange({ ...current, notes }, "notes updated")
              },
            })
            return
          }
          case "field:harness": {
            void (async () => {
              const cliList = await props.config.api.listCliProviders().catch(() => [])
              const cliMap = new Map(cliList.map((item) => [item.id, item]))
              props.dialog.push(() => (
                <DialogSelect
                  title="Select Person Harness"
                  placeholder="Filter harnesses (veasel, agy, claude-code, codex, custom)…"
                  current={current.harness ?? "veasel"}
                  dismissOnSelect={false}
                  options={PERSON_HARNESS_CATALOG.map((item) => {
                    const live = cliMap.get(item.id)
                    const statusText = live
                      ? live.installed
                        ? `${formatLocalCliBadge(live)}${live.version ? ` · ${safeModelCatalogText(live.version)}` : ""}`
                        : "not installed locally"
                      : item.description
                    return {
                      title: item.name,
                      value: item.id,
                      description: `${item.id} (${item.protocol}) · ${statusText}`,
                      searchText: `${item.id} ${item.name} ${item.binary} ${item.protocol} ${item.description}`,
                    }
                  })}
                  onSelect={(opt) => {
                    const nextHarness = opt.value as PersonHarnessId
                    if (nextHarness === "custom" && !current.custom_command) {
                      pushPrompt({
                        title: "Custom Harness Command",
                        description: "Executable name or absolute path (argv-only; no shell metacharacters).",
                        placeholder: "/usr/local/bin/my-agent",
                        onSubmit: (cmd) => {
                          const custom_command = cmd.trim()
                          if (!custom_command) return false
                          props.dialog.pop()
                          persistChange(
                            { ...current, harness: "custom", custom_command },
                            `harness -> custom (${custom_command})`,
                          )
                        },
                      })
                      return
                    }
                    props.dialog.pop()
                    persistChange({ ...current, harness: nextHarness }, `harness -> ${nextHarness}`)
                  }}
                />
              ), { size: "large" })
            })()
            return
          }
          case "field:custom_command": {
            pushPrompt({
              title: "Custom Harness Command",
              description: "Single executable name or absolute path (no shell metacharacters). Leave blank to clear.",
              value: current.custom_command ?? "",
              placeholder: "/usr/local/bin/my-agent",
              onSubmit: (val) => {
                const custom_command = val.trim() || undefined
                persistChange({ ...current, custom_command }, "custom_command updated")
              },
            })
            return
          }
          case "field:cli_flags": {
            pushPrompt({
              title: "CLI Flags",
              description: "Space- or comma-separated argv flags (max 32). Leave blank to clear.",
              value: (current.cli_flags ?? []).join(" "),
              placeholder: "--model sonnet --max-turns 8",
              onSubmit: (val) => {
                const cli_flags = parseCliFlagsInput(val)
                persistChange({ ...current, cli_flags }, `cli_flags (${cli_flags.length})`)
              },
            })
            return
          }
          case "field:system_prompt": {
            pushPrompt({
              title: "System Prompt",
              description: "Prepended to session instructions (no API keys/tokens). Leave blank to clear.",
              value: current.system_prompt ?? "",
              placeholder: "You are a careful systems architect…",
              onSubmit: (val) => {
                const system_prompt = val.trim() || undefined
                persistChange({ ...current, system_prompt }, "system_prompt updated")
              },
            })
            return
          }
          case "field:provider": {
            void (async () => {
              try {
                const view = await props.config.api.getModelSettings()
                const rawCli = Array.isArray(view.cli_providers) && view.cli_providers.length > 0
                  ? view.cli_providers
                  : await props.config.api.listCliProviders().catch(() => [])
                const merged = mergeProvidersWithLocalCli(
                  view.providers,
                  Array.isArray(rawCli) ? rawCli : [],
                  current.preferred_provider || view.active_provider,
                  view.configured_providers,
                )
                const defaultProviderOption = {
                  id: "__default__",
                  name: "Default (use harness / workspace provider)",
                  description: "Clear preferred_provider override",
                  protocol: "installed-cli" as const,
                  base_url: "",
                  environment_key: "",
                  requires_api_key: false,
                }
                props.dialog.push(() => (
                  <ProviderSettingsDialog
                    mode="models"
                    stacked={true}
                    providers={[defaultProviderOption, ...merged.providers]}
                    configuredProviders={merged.configuredProviders}
                    activeProvider={current.preferred_provider || "__default__"}
                    onSelect={(provider) => {
                      props.dialog.pop()
                      const nextProvider = provider.id === "__default__" ? "" : provider.id
                      const prevProvider = current.preferred_provider ?? ""
                      const nextModel = nextProvider !== prevProvider ? undefined : current.preferred_model
                      persistChange(
                        {
                          ...current,
                          preferred_provider: nextProvider,
                          preferred_model: nextModel,
                        },
                        nextProvider ? `provider -> ${nextProvider}` : "provider -> default",
                      )
                    }}
                  />
                ), { size: "large" })
              } catch (error) {
                pushAlert(
                  "Could not load providers",
                  error instanceof Error ? error.message : "Provider catalog unavailable",
                )
              }
            })()
            return
          }
          case "field:model": {
            void (async () => {
              const harness = current.harness?.trim() || ""
              let provider =
                current.preferred_provider?.trim() ||
                (harness && harness !== "veasel" && harness !== "custom" ? harness : "")
              if (!provider && harness !== "custom") {
                const settings = await props.config.api.getModelSettings().catch(() => undefined)
                provider = settings?.active_provider ?? ""
              }
              let models: ModelCatalogEntry[] = []
              if (provider) {
                try {
                  const res = await props.config.api.listModels(provider)
                  models = res.models ?? []
                } catch {
                  models = []
                }
                if (models.length === 0) {
                  const cliList = await props.config.api.listCliProviders().catch(() => [])
                  const cli = cliList.find((item) => item.id === provider)
                  models = resolveFallbackModelsForHarness(provider, cli)
                }
              }
              props.dialog.push(() => (
                <DialogSelect
                  title={provider ? `Select Model · ${provider}` : "Select Model"}
                  placeholder="Filter models or enter manually…"
                  current={current.preferred_model || "default"}
                  dismissOnSelect={false}
                  options={[
                    {
                      title: "Default model",
                      value: "default",
                      description: "Use provider or CLI default model",
                    },
                    {
                      title: "+ Enter model ID manually…",
                      value: "__manual__",
                      description: provider ? `Type exact model ID for ${provider}` : "Type exact model ID",
                    },
                    ...models.map((m) => ({
                      title: safeModelCatalogText(m.name || m.id) || m.id,
                      value: m.id,
                      description: safeModelCatalogText(m.id),
                      searchText: `${m.id} ${m.name}`,
                    })),
                  ]}
                  onSelect={(opt) => {
                    if (opt.value === "__manual__") {
                      pushPrompt({
                        title: "Preferred Model ID",
                        value: current.preferred_model ?? "",
                        placeholder: "claude-sonnet-4-5",
                        onSubmit: (val) => {
                          const preferred_model = val.trim() || undefined
                          props.dialog.pop()
                          persistChange(
                            { ...current, preferred_model },
                            `model -> ${preferred_model ?? "default"}`,
                          )
                        },
                      })
                      return
                    }
                    props.dialog.pop()
                    persistChange({ ...current, preferred_model: opt.value }, `model -> ${opt.value}`)
                  }}
                />
              ), { size: "large" })
            })()
            return
          }
          case "field:reasoning_effort": {
            void (async () => {
              const harness = current.harness?.trim() || ""
              const providerId =
                current.preferred_provider?.trim() ||
                (harness && harness !== "veasel" && harness !== "custom" ? harness : "")
              const cliProviders = await props.config.api.listCliProviders().catch(() => [])
              let models: ModelCatalogEntry[] = []
              if (providerId) {
                try {
                  const res = await props.config.api.listModels(providerId)
                  models = res.models ?? []
                } catch {
                  models = []
                }
              }
              const supported = resolveSupportedEfforts({
                providerId,
                modelId: current.preferred_model,
                cliProviders,
                models,
              })
              const currentEffort = normalizeReasoningEffort(current.reasoning_effort) ?? ""
              props.dialog.push(() => (
                <DialogSelect
                  title={providerId ? `Reasoning Effort · ${providerId}` : "Reasoning Effort"}
                  placeholder="Filter effort levels…"
                  current={currentEffort}
                  dismissOnSelect={false}
                  flatOnFilter={true}
                  options={effortOptions(supported, currentEffort)}
                  onSelect={(opt) => {
                    props.dialog.pop()
                    persistChange(
                      { ...current, reasoning_effort: opt.value },
                      opt.value ? `reasoning_effort -> ${opt.value}` : "reasoning_effort -> default",
                    )
                  }}
                />
              ), { size: "large" })
            })()
            return
          }
          case "field:permission_mode": {
            props.dialog.push(() => (
              <DialogSelect
                title="Permission Mode"
                current={current.permission_mode ?? "ask"}
                dismissOnSelect={false}
                options={PERSON_PERMISSION_MODES.map((m) => ({
                  title: m.title,
                  value: m.id,
                  description: m.description,
                }))}
                onSelect={(opt) => {
                  const mode = opt.value as PersonPermissionMode
                  if (mode === "bypass") {
                    props.dialog.push(() => (
                      <DialogSelect
                        title="Enable bypass permission mode?"
                        dismissOnSelect={false}
                        options={[
                          {
                            title: "Cancel",
                            value: "cancel",
                            description: "Keep current permission mode",
                          },
                          {
                            title: "Enable bypass",
                            value: "confirm",
                            description: "Tools and edits may run without prompts when this Person starts",
                          },
                        ]}
                        onSelect={(confirmOpt) => {
                          props.dialog.pop()
                          if (confirmOpt.value === "confirm") {
                            props.dialog.pop()
                            persistChange(
                              { ...current, permission_mode: "bypass" },
                              "permission_mode -> bypass",
                              true,
                            )
                          }
                        }}
                      />
                    ), { size: "large" })
                    return
                  }
                  props.dialog.pop()
                  persistChange({ ...current, permission_mode: mode }, `permission_mode -> ${mode}`)
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:allow_tools": {
            pushPrompt({
              title: "Allow Tools",
              description: "Comma-separated tool patterns (max 32). Leave blank to clear.",
              value: (current.permissions?.allow_tools ?? []).join(", "),
              placeholder: "read_file, list_dir, grep",
              onSubmit: (val) => {
                const allow_tools = parseCsvList(val).slice(0, 32)
                persistChange(
                  { ...current, permissions: { ...current.permissions, allow_tools } },
                  `allow_tools (${allow_tools.length})`,
                )
              },
            })
            return
          }
          case "field:deny_tools": {
            pushPrompt({
              title: "Deny Tools",
              description: "Comma-separated denied tool patterns (fail-closed, max 32).",
              value: (current.permissions?.deny_tools ?? []).join(", "),
              placeholder: "run_shell, write_file",
              onSubmit: (val) => {
                const deny_tools = parseCsvList(val).slice(0, 32)
                persistChange(
                  { ...current, permissions: { ...current.permissions, deny_tools } },
                  `deny_tools (${deny_tools.length})`,
                )
              },
            })
            return
          }
          case "field:allow_auto_edit": {
            const next = !current.permissions?.allow_auto_edit
            persistChange(
              { ...current, permissions: { ...current.permissions, allow_auto_edit: next } },
              `allow_auto_edit=${next}`,
            )
            return
          }
          case "field:allow_autonomous": {
            const next = !current.permissions?.allow_autonomous
            persistChange(
              { ...current, permissions: { ...current.permissions, allow_autonomous: next } },
              `allow_autonomous=${next}`,
            )
            return
          }
          case "field:isolation": {
            props.dialog.push(() => (
              <DialogSelect
                title="Workspace Isolation"
                current={current.isolation ?? "inherited"}
                dismissOnSelect={false}
                options={PERSON_ISOLATION_MODES.map((m) => ({
                  title: m.id,
                  value: m.id,
                  description: m.description,
                }))}
                onSelect={(opt) => {
                  const isolation = opt.value as "inherited" | "worktree" | "session"
                  props.dialog.pop()
                  persistChange({ ...current, isolation }, `isolation -> ${isolation}`)
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:skills": {
            void (async () => {
              const catalog = await props.config.api
                .listSkills(props.config.workspace)
                .catch(() => ({ skills: [] as ApiDiscoveredSkill[] }))
              pushMultiToggle({
                title: "Person Skills",
                placeholder: "Filter discovered skills…",
                available: catalog.skills.map((s) => ({
                  value: s.key || s.name,
                  description: safeModelCatalogText(s.description) || `${s.source} (${s.scope})`,
                })),
                initialSelected: current.skills ?? [],
                allowManual: true,
                onSave: (skills) => persistChange({ ...current, skills }, `skills (${skills.length})`),
              })
            })()
            return
          }
          case "field:mcp_servers": {
            void (async () => {
              const res = await props.config.api
                .listMcpServers(props.config.workspace)
                .catch(() => ({ servers: [] as ApiConfiguredMcpServer[] }))
              pushMultiToggle({
                title: "Person MCP Servers",
                placeholder: "Filter MCP servers…",
                available: res.servers.map((s) => ({
                  value: s.name,
                  description: `${s.transport}${s.enabled ? " · enabled" : " · disabled"}`,
                })),
                initialSelected: current.mcp_servers ?? [],
                allowManual: true,
                onSave: (mcp_servers) =>
                  persistChange({ ...current, mcp_servers }, `mcp_servers (${mcp_servers.length})`),
              })
            })()
            return
          }
          case "field:capabilities": {
            pushPrompt({
              title: "Capabilities",
              description: "Comma-separated capability tags.",
              value: (current.capabilities ?? []).join(", "),
              placeholder: "architecture, code-review, testing",
              onSubmit: (val) => {
                const capabilities = parseCsvList(val)
                persistChange({ ...current, capabilities }, `capabilities (${capabilities.length})`)
              },
            })
            return
          }
          case "field:budget": {
            const b = current.budget ?? {}
            props.dialog.push(() => (
              <DialogSelect
                title="Person Budget"
                dismissOnSelect={false}
                options={[
                  {
                    title: `Max Tokens: ${b.max_tokens ?? "(runtime default)"}`,
                    value: "tokens",
                    description: "Maximum tokens per turn/run",
                  },
                  {
                    title: `Max Cost USD: ${b.max_cost_usd ?? "(runtime default)"}`,
                    value: "cost",
                    description: "Maximum USD cost ceiling",
                  },
                  {
                    title: `Max Seconds: ${b.max_seconds ?? "(runtime default)"}`,
                    value: "seconds",
                    description: "Turn timeout in seconds",
                  },
                  {
                    title: "Clear all budget overrides",
                    value: "clear",
                    description: "Use global runtime policy defaults",
                  },
                ]}
                onSelect={(opt) => {
                  if (opt.value === "clear") {
                    props.dialog.pop()
                    persistChange({ ...current, budget: undefined }, "budget cleared")
                    return
                  }
                  if (opt.value === "tokens") {
                    pushPrompt({
                      title: "Max Tokens",
                      value: b.max_tokens !== undefined ? String(b.max_tokens) : "",
                      placeholder: "200000",
                      onSubmit: (val) => {
                        const trimmed = val.trim()
                        if (!trimmed) {
                          props.dialog.pop()
                          persistChange(
                            { ...current, budget: { ...b, max_tokens: undefined } },
                            "max_tokens cleared",
                          )
                          return
                        }
                        const parsed = Number.parseInt(trimmed, 10)
                        if (!Number.isFinite(parsed) || parsed <= 0) return false
                        props.dialog.pop()
                        persistChange({ ...current, budget: { ...b, max_tokens: parsed } }, `max_tokens=${parsed}`)
                      },
                    })
                    return
                  }
                  if (opt.value === "cost") {
                    pushPrompt({
                      title: "Max Cost USD",
                      value: b.max_cost_usd !== undefined ? String(b.max_cost_usd) : "",
                      placeholder: "2.50",
                      onSubmit: (val) => {
                        const trimmed = val.trim()
                        if (!trimmed) {
                          props.dialog.pop()
                          persistChange(
                            { ...current, budget: { ...b, max_cost_usd: undefined } },
                            "max_cost_usd cleared",
                          )
                          return
                        }
                        const parsed = Number.parseFloat(trimmed)
                        if (!Number.isFinite(parsed) || parsed <= 0) return false
                        props.dialog.pop()
                        persistChange(
                          { ...current, budget: { ...b, max_cost_usd: parsed } },
                          `max_cost_usd=$${parsed}`,
                        )
                      },
                    })
                    return
                  }
                  if (opt.value === "seconds") {
                    pushPrompt({
                      title: "Max Seconds",
                      value: b.max_seconds !== undefined ? String(b.max_seconds) : "",
                      placeholder: "300",
                      onSubmit: (val) => {
                        const trimmed = val.trim()
                        if (!trimmed) {
                          props.dialog.pop()
                          persistChange(
                            { ...current, budget: { ...b, max_seconds: undefined } },
                            "max_seconds cleared",
                          )
                          return
                        }
                        const parsed = Number.parseInt(trimmed, 10)
                        if (!Number.isFinite(parsed) || parsed <= 0) return false
                        props.dialog.pop()
                        persistChange({ ...current, budget: { ...b, max_seconds: parsed } }, `max_seconds=${parsed}s`)
                      },
                    })
                  }
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:avatar_sprite": {
            const av = current.avatar ?? {}
            props.dialog.push(() => (
              <DialogSelect
                title="Avatar & NPC Sprite"
                dismissOnSelect={false}
                options={[
                  ...PERSON_SPRITE_PRESETS.map((sprite) => ({
                    title: `Sprite: ${sprite}`,
                    value: `sprite:${sprite}`,
                    description: `Set HD-2D NPC sprite to ${sprite}`,
                  })),
                  ...PERSON_CHARACTER_PRESETS.map((character) => ({
                    title: `Archetype: ${character}`,
                    value: `char:${character}`,
                    description: `Set base person@1 character to ${character}`,
                  })),
                  {
                    title: `Accent Color: ${av.accent ?? "#4FD1C5"}`,
                    value: "accent",
                    description: "Edit #RRGGBB hex accent color",
                  },
                ]}
                onSelect={(opt) => {
                  if (opt.value.startsWith("sprite:")) {
                    const sprite = opt.value.slice("sprite:".length)
                    props.dialog.pop()
                    persistChange({ ...current, avatar: { ...av, sprite } }, `sprite -> ${sprite}`)
                    return
                  }
                  if (opt.value.startsWith("char:")) {
                    const character = opt.value.slice("char:".length)
                    props.dialog.pop()
                    persistChange({ ...current, avatar: { ...av, character } }, `character -> ${character}`)
                    return
                  }
                  if (opt.value === "accent") {
                    pushPrompt({
                      title: "Accent Color (#RRGGBB)",
                      value: av.accent ?? "#4FD1C5",
                      placeholder: "#4FD1C5",
                      onSubmit: (val) => {
                        const trimmed = val.trim()
                        if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) return false
                        props.dialog.pop()
                        persistChange({ ...current, avatar: { ...av, accent: trimmed } }, `accent -> ${trimmed}`)
                      },
                    })
                  }
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:avatar_gear": {
            const av = current.avatar ?? {}
            props.dialog.push(() => (
              <DialogSelect
                title="NPC Gear"
                dismissOnSelect={false}
                options={[
                  ...PERSON_OUTFIT_PRESETS.map((outfit) => ({
                    title: `Outfit: ${outfit}`,
                    value: `outfit:${outfit}`,
                    category: "Outfit",
                  })),
                  ...PERSON_HAT_PRESETS.map((hat) => ({
                    title: `Hat: ${hat}`,
                    value: `hat:${hat}`,
                    category: "Hat",
                  })),
                  ...PERSON_ACCESSORY_PRESETS.map((accessory) => ({
                    title: `Accessory: ${accessory}`,
                    value: `acc:${accessory}`,
                    category: "Accessory",
                  })),
                ]}
                onSelect={(opt) => {
                  if (opt.value.startsWith("outfit:")) {
                    const outfit = opt.value.slice("outfit:".length)
                    props.dialog.pop()
                    persistChange({ ...current, avatar: { ...av, outfit } }, `outfit -> ${outfit}`)
                    return
                  }
                  if (opt.value.startsWith("hat:")) {
                    const hat = opt.value.slice("hat:".length)
                    props.dialog.pop()
                    persistChange({ ...current, avatar: { ...av, hat } }, `hat -> ${hat}`)
                    return
                  }
                  if (opt.value.startsWith("acc:")) {
                    const accessory = opt.value.slice("acc:".length)
                    props.dialog.pop()
                    persistChange({ ...current, avatar: { ...av, accessory } }, `accessory -> ${accessory}`)
                  }
                }}
              />
            ), { size: "large" })
            return
          }
          case "field:studio_bindings": {
            void (async () => {
              const res = await props.config.api
                .listStudios(props.config.workspace)
                .catch(() => ({ ok: true, studios: [] as ApiStudioProfile[] }))
              const byId = new Map<string, string>()
              for (const id of STANDARD_STUDIO_IDS) byId.set(id, "World room / Studio")
              for (const studio of res.studios) byId.set(studio.id, studio.description || studio.name)
              const available = [...byId.entries()].map(([value, description]) => ({ value, description }))
              pushMultiToggle({
                title: "Studio Bindings",
                placeholder: "Filter studios / World rooms…",
                available,
                initialSelected: current.studio_bindings ?? [],
                allowManual: true,
                onSave: (studio_bindings) =>
                  persistChange({ ...current, studio_bindings }, `studio_bindings (${studio_bindings.length})`),
              })
            })()
            return
          }
          case "field:project_bindings": {
            void (async () => {
              const res = await props.config.api
                .listProjects(props.config.workspace)
                .catch(() => ({ ok: true, projects: [] as ApiUniversalProject[] }))
              pushMultiToggle({
                title: "Project Bindings",
                placeholder: "Filter projects…",
                available: res.projects.map((p) => {
                  const value = p.name || p.id || p.target
                  return {
                    value,
                    description: `${p.id && p.id !== value ? `${p.id} · ` : ""}${p.target || p.kind || "workspace project"}`,
                  }
                }),
                initialSelected: current.project_bindings ?? [],
                allowManual: true,
                onSave: (project_bindings) =>
                  persistChange({ ...current, project_bindings }, `project_bindings (${project_bindings.length})`),
              })
            })()
            return
          }
        }
      }}
    />
  )
}

function PeopleHubDialog(props: {
  dialog: DialogHost
  config: PersonConfigDialogProps
  people: Accessor<ApiPerson[]>
  setPeople: Setter<ApiPerson[]>
  loaded: Accessor<boolean>
  setLoaded: Setter<boolean>
  openEditor: (person: ApiPerson, isNew: boolean) => void
}) {
  const people = props.people
  const setPeople = props.setPeople
  const [loading, setLoading] = createSignal(!props.loaded())
  const [error, setError] = createSignal<string>()

  const load = async () => {
    setLoading(true)
    try {
      const res = await props.config.api.listPeople(props.config.workspace)
      setPeople(res.people ?? [])
      props.setLoaded(true)
      setError(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load People")
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    if (!props.loaded()) void load()
  })

  const options = createMemo((): DialogSelectOption<string>[] => {
    const list = people()
    const createOption: DialogSelectOption<string> = {
      title: "+ Create new Person…",
      value: "__create__",
      category: "Actions",
      description: "Configure a new persistent collaborator with harness, provider, skills, and NPC sprite",
      searchText: "create new add person collaborator",
    }
    if (loading() && list.length === 0) {
      return [createOption, { title: "Loading People…", value: "__loading__", description: "Fetching /v1/people" }]
    }
    if (error() && list.length === 0) {
      return [createOption, { title: "People unavailable", value: "__error__", description: error() }]
    }
    return [
      createOption,
      ...list.map((person) => {
        const harness = person.harness || "veasel"
        const runner = person.preferred_provider
          ? `${harness} · ${person.preferred_provider}${person.preferred_model ? `/${person.preferred_model}` : ""}`
          : harness
        return {
          title: `${person.archived ? "[archived] " : ""}${person.name} (${person.role})`,
          value: `person:${person.id}`,
          category: person.archived ? "Archived People (Enter to configure/restore)" : "People (Enter to configure)",
          description: `${runner} · ${clip(person.goal, 48)}`,
          searchText: `${person.id} ${person.name} ${person.role} ${harness} ${person.preferred_provider ?? ""} ${person.goal}`,
        }
      }),
    ]
  })

  return (
    <DialogSelect
      title="People: In-App Configuration"
      placeholder="Filter people or create new…"
      footer="Enter edits or creates a Person live · Esc closes"
      dismissOnSelect={false}
      options={options()}
      onSelect={(option) => {
        if (option.value === "__create__") {
          props.dialog.push(() => (
            <DialogPrompt
              title="New Person Name"
              description="Enter a display name; customize harness, flags, provider, skills, and NPC sprite next."
              placeholder="e.g. Ada Lovelace"
              confirmLabel="Continue"
              stacked={true}
              onConfirm={(val) => {
                const name = val.trim()
                if (!name) return false
                const draft = createDefaultPersonDraft({ name, id: slugifyPersonId(name) })
                props.dialog.pop()
                props.openEditor(draft, true)
                return false
              }}
            />
          ))
          return
        }
        if (option.value.startsWith("person:")) {
          const id = option.value.slice("person:".length)
          const target = people().find((item) => item.id === id)
          if (!target) return
          props.openEditor(target, false)
        }
      }}
    />
  )
}

export function openPersonConfigDialog(
  dialog: DialogHost,
  props: PersonConfigDialogProps,
) {
  const [people, setPeople] = createSignal<ApiPerson[]>([])
  const [loaded, setLoaded] = createSignal(false)
  const [editorPerson, setEditorPerson] = createSignal<ApiPerson>(
    props.initialPerson ?? createDefaultPersonDraft(),
  )
  const [editorIsNew, setEditorIsNew] = createSignal(false)
  const [bypassConfirmed, setBypassConfirmed] = createSignal(
    props.initialPerson?.permission_mode === "bypass",
  )
  const [saving, setSaving] = createSignal(false)
  const [lastField, setLastField] = createSignal<string | undefined>(undefined)

  const upsertLocal = (saved: ApiPerson) => {
    setPeople((prev) => {
      const idx = prev.findIndex((p) => p.id === saved.id)
      if (idx >= 0) {
        const copy = [...prev]
        copy[idx] = saved
        return copy
      }
      return [saved, ...prev]
    })
  }

  const pushEditor = (target: ApiPerson, isNew: boolean) => {
    setEditorPerson(target)
    setEditorIsNew(isNew)
    setBypassConfirmed(target.permission_mode === "bypass")
    setSaving(false)
    setLastField(undefined)
    dialog.push(
      () => (
        <PersonEditorDialog
          dialog={dialog}
          config={props}
          person={editorPerson}
          setPerson={setEditorPerson}
          isNew={editorIsNew}
          setIsNew={setEditorIsNew}
          bypassConfirmed={bypassConfirmed}
          setBypassConfirmed={setBypassConfirmed}
          saving={saving}
          setSaving={setSaving}
          lastField={lastField}
          setLastField={setLastField}
          onUpdatedInHub={upsertLocal}
        />
      ),
      { size: "large" },
    )
  }

  if (props.initialPerson) {
    setEditorPerson(props.initialPerson)
    setEditorIsNew(false)
    setBypassConfirmed(props.initialPerson.permission_mode === "bypass")
    setSaving(false)
    setLastField(undefined)
    dialog.replace(
      () => (
        <PersonEditorDialog
          dialog={dialog}
          config={props}
          person={editorPerson}
          setPerson={setEditorPerson}
          isNew={editorIsNew}
          setIsNew={setEditorIsNew}
          bypassConfirmed={bypassConfirmed}
          setBypassConfirmed={setBypassConfirmed}
          saving={saving}
          setSaving={setSaving}
          lastField={lastField}
          setLastField={setLastField}
          onUpdatedInHub={upsertLocal}
        />
      ),
      { size: "large", onClose: props.onCancel },
    )
    return
  }
  dialog.replace(
    () => (
      <PeopleHubDialog
        dialog={dialog}
        config={props}
        people={people}
        setPeople={setPeople}
        loaded={loaded}
        setLoaded={setLoaded}
        openEditor={pushEditor}
      />
    ),
    { size: "large", onClose: props.onCancel },
  )
}
