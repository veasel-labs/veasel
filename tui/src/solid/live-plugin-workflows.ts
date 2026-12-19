import type { PluginLinkScope, VeaselApiClient } from "../api-client"
import type { DialogHost } from "./ui/dialog"
import type { ToastHost } from "./ui/toast"
import { formatPluginScopeBadge } from "./component/agent-dialog"
import { openDialogAlert } from "./ui/dialog-alert"
import { openDialogConfirm } from "./ui/dialog-confirm"
import { openDialogPrompt } from "./ui/dialog-prompt"
import { openDialogSelect } from "./ui/dialog-select"

export function createLivePluginWorkflows(deps: {
  api: VeaselApiClient
  dialog: DialogHost
  toast: ToastHost
  setComposerFocused: (focused: boolean) => void
}) {
  const { api, dialog, toast, setComposerFocused } = deps

  const openPlugins = async (filter = "") => {
    setComposerFocused(false)
    try {
      const catalog = await api.listPluginLinks()
      const needle = filter.trim().toLowerCase()
      const links = catalog.links.filter((link) => {
        if (!needle) return true
        const badge = formatPluginScopeBadge(link.scope)
        const groups = (link.scope?.group_ids ?? []).join(" ")
        const projects = (link.scope?.project_ids ?? []).join(" ")
        const haystack = `${link.name} ${link.path} ${link.display_name ?? ""} ${link.description ?? ""} ${badge} ${groups} ${projects}`.toLowerCase()
        return needle.split(/\s+/).every((token) => haystack.includes(token))
      })
      if (links.length === 0) {
        openDialogAlert(dialog, {
          title: "Plugins",
          message: needle
            ? `No plugin links match “${filter.trim()}”.`
            : "No managed plugin links. Use /plugin add [--replace] [--scope ...] <absolute-path> to link a local Agent Plugin package.",
          onConfirm: () => setComposerFocused(true),
        })
        return
      }
      openDialogSelect(dialog, {
        title: "Plugin links",
        placeholder: "Filter plugins…",
        options: links.map((link) => {
          const badge = formatPluginScopeBadge(link.scope)
          const groups = (link.scope?.group_ids ?? []).join(" ")
          const projects = (link.scope?.project_ids ?? []).join(" ")
          return {
            title: link.display_name?.trim() || link.name,
            value: link.name,
            description: `[${badge}] ${link.path}`,
            searchText: `${link.name} ${link.path} ${link.display_name ?? ""} ${link.description ?? ""} ${badge} ${groups} ${projects}`,
          }
        }),
        onSelect: (option) => {
          toast.info(`Linked · ${option.value}`, "Plugins")
          setComposerFocused(true)
        },
        onCancel: () => setComposerFocused(true),
        footer: "Enter selects · /plugin add|scope|remove",
      })
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Plugins",
        message: error instanceof Error ? error.message : "could not list plugin links",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const remove = async (name: string) => {
    setComposerFocused(false)
    try {
      const catalog = await api.listPluginLinks()
      const link = catalog.links.find((item) => item.name === name)
      if (!link) {
        toast.info(`Plugin link ${name} is no longer managed`, "Plugins")
        setComposerFocused(true)
        return
      }
      openDialogConfirm(dialog, {
        title: "Remove plugin link?",
        message: `Remove ${link.name} from Veasel's managed plugins? This removes only its managed symlink and registry entry; package files remain untouched.\n${link.path}`,
        label: { confirm: "Remove link", cancel: "Keep link" },
        onClose: () => setComposerFocused(true),
        onConfirm: () => {
          void api.removePluginLink(link.name).then(() => {
            toast.success(`Removed plugin link · ${link.name}`, "Plugins")
          }).catch((error) => {
            openDialogAlert(dialog, {
              title: "Plugin removal failed",
              message: error instanceof Error ? error.message : "could not remove plugin link",
              onConfirm: () => setComposerFocused(true),
            })
          }).finally(() => setComposerFocused(true))
        },
      })
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Plugin removal failed",
        message: error instanceof Error ? error.message : "could not load plugin link",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const add = (rawPath?: string, replace = false, scope?: PluginLinkScope) => {
    const path = rawPath?.trim()
    if (!path) {
      setComposerFocused(false)
      openDialogPrompt(dialog, {
        title: "Add local Agent Plugin",
        description: "Choose an absolute path to an existing package directory. Veasel links it without copying or downloading files.",
        placeholder: "/absolute/path/to/plugin",
        confirmLabel: "Validate and link",
        onConfirm: (value) => queueMicrotask(() => add(value, replace, scope)),
        onCancel: () => setComposerFocused(true),
      })
      return
    }

    const perform = () => {
      void api.addPluginLink(path, replace, scope).then((link) => {
        const effectiveScope = link.scope ?? scope
        const badge = effectiveScope ? formatPluginScopeBadge(effectiveScope) : "global"
        const suffix = badge !== "global" ? ` [${badge}]` : ""
        toast.success(`Linked plugin · ${link.name}${suffix}`, "Plugins")
      }).catch((error) => {
        openDialogAlert(dialog, {
          title: "Plugin link failed",
          message: error instanceof Error ? error.message : "could not link plugin package",
          onConfirm: () => setComposerFocused(true),
        })
      }).finally(() => setComposerFocused(true))
    }

    if (!replace) {
      perform()
      return
    }
    setComposerFocused(false)
    openDialogConfirm(dialog, {
      title: "Replace plugin link?",
      message: `The validated package at this path may replace an existing managed link. Existing package files are not deleted.\n${path}`,
      label: { confirm: "Replace link", cancel: "Keep current link" },
      onClose: () => setComposerFocused(true),
      onConfirm: perform,
    })
  }

  const updateScope = async (name?: string, scope?: PluginLinkScope) => {
    const trimmedName = name?.trim()
    if (!trimmedName || !scope) {
      setComposerFocused(false)
      openDialogAlert(dialog, {
        title: "Plugin scope",
        message: "Usage: /plugin scope <name> [--scope global|group|project|social] [--group <id>] [--project <id>] [--social-only]",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    try {
      const updated = await api.updatePluginLinkScope(trimmedName, scope)
      const badge = formatPluginScopeBadge(updated.scope ?? scope)
      toast.success(`Updated scope · ${updated.name} [${badge}]`, "Plugins")
    } catch (error) {
      setComposerFocused(false)
      openDialogAlert(dialog, {
        title: "Plugin scope update failed",
        message: error instanceof Error ? error.message : "could not update plugin link scope",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(true)
  }

  return { openPlugins, add, remove, updateScope }
}
