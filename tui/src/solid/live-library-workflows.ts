import type { ApiLibraryEntry, LibraryInstallOptions, VeaselApiClient } from "../api-client"
import {
  buildLibraryInstallCommand,
  formatLibraryEntryDetails,
  formatLibraryInstallError,
  libraryEntryNeedsOptIn,
} from "../library-catalog"
import { openLibraryDialog } from "./component/library-dialog"
import type { DialogHost } from "./ui/dialog"
import { openDialogAlert } from "./ui/dialog-alert"
import { openDialogConfirm } from "./ui/dialog-confirm"
import { openDialogSelect, type DialogSelectOption } from "./ui/dialog-select"
import type { ToastHost } from "./ui/toast"

export function createLiveLibraryWorkflows(deps: {
  api: VeaselApiClient
  dialog: DialogHost
  toast: ToastHost
  setComposerFocused: (focused: boolean) => void
}) {
  const { api, dialog, toast, setComposerFocused } = deps

  const install = async (id?: string, options: LibraryInstallOptions = {}) => {
    const trimmed = id?.trim()
    if (!trimmed) {
      setComposerFocused(false)
      openDialogAlert(dialog, {
        title: "Library plugin id required",
        message:
          "Use /library install <id> [--allow-community] [--accept-dangerous] [--update]. Open /library to browse catalog entries.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    try {
      const link = await api.installLibraryPlugin(trimmed, options)
      toast.success(
        `Installed ${link.name} -> ${link.path} · skills=${link.skill_count ?? 0} mcp=${link.mcp_server_count ?? 0}`,
        "Library",
      )
      setComposerFocused(true)
    } catch (error) {
      const formatted = formatLibraryInstallError(trimmed, error, options)
      setComposerFocused(false)
      openDialogAlert(dialog, {
        title: formatted.title,
        message: formatted.message,
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  const remove = (id?: string) => {
    const trimmed = id?.trim()
    if (!trimmed) {
      setComposerFocused(false)
      openDialogAlert(dialog, {
        title: "Library plugin id required",
        message: "Use /library remove <id>. Open /library to view installed entries.",
        onConfirm: () => setComposerFocused(true),
      })
      return
    }
    setComposerFocused(false)
    openDialogConfirm(dialog, {
      title: "Remove library plugin?",
      message: `Remove ${trimmed} from Veasel's managed plugins? This removes only its managed link and registry entry; package files remain untouched.`,
      label: { confirm: "Remove plugin", cancel: "Keep plugin" },
      onClose: () => setComposerFocused(true),
      onConfirm: () => {
        void api.removeLibraryPlugin(trimmed).then((removal) => {
          toast.success(`Removed library plugin · ${removal.removed || trimmed}`, "Library")
        }).catch((error) => {
          openDialogAlert(dialog, {
            title: "Library removal failed",
            message: error instanceof Error ? error.message : "could not remove library plugin",
            onConfirm: () => setComposerFocused(true),
          })
        }).finally(() => setComposerFocused(true))
      },
    })
  }

  const confirmInteractiveInstall = (entry: ApiLibraryEntry, update: boolean) => {
    const needs = libraryEntryNeedsOptIn(entry)
    if (!needs.community && !needs.dangerous) {
      dialog.clear()
      void install(entry.id, { allow_community: false, accept_dangerous: false, update })
      return
    }
    const reasons: string[] = []
    if (needs.community) {
      reasons.push("Community trust tier requires explicit --allow-community opt-in.")
    }
    if (needs.dangerous) {
      reasons.push("Declared dangerous permissions require explicit --accept-dangerous acknowledgement.")
    }
    const command = buildLibraryInstallCommand(entry.id, {
      allow_community: needs.community,
      accept_dangerous: needs.dangerous,
      update,
    })
    openDialogConfirm(dialog, {
      title: `${update ? "Update" : "Install"} ${entry.id} with opt-in?`,
      message: `${reasons.join("\n")}\n\nPermissions: ${entry.permissions_summary || "none"}\nCommand equivalent: ${command}`,
      label: { confirm: update ? "Confirm & update" : "Confirm & install", cancel: "Cancel" },
      onClose: () => setComposerFocused(true),
      onConfirm: () => {
        void install(entry.id, {
          allow_community: needs.community,
          accept_dangerous: needs.dangerous,
          update,
        })
      },
    })
  }

  const openEntryActions = (entry: ApiLibraryEntry, reopenList: () => void) => {
    if (!entry.installable && !entry.installed) {
      openDialogAlert(dialog, {
        title: `Library · ${entry.id}`,
        message: `${formatLibraryEntryDetails(entry)}\n\nCannot install: ${entry.installable_reason || "entry is not installable"}`,
        confirmLabel: "back",
        onConfirm: reopenList,
        onCancel: reopenList,
      })
      return
    }

    const actions: DialogSelectOption<string>[] = []
    if (!entry.installed && entry.installable) {
      const needs = libraryEntryNeedsOptIn(entry)
      actions.push({
        title: needs.community || needs.dangerous
          ? "Install plugin (explicit opt-in required)"
          : "Install plugin",
        value: "install",
        description: entry.permissions_summary || "no declared permissions",
      })
    }
    if (entry.installed) {
      if (entry.installable) {
        actions.push({
          title: "Update plugin (--update)",
          value: "update",
          description: "Replace existing managed link from pinned catalog source",
        })
      }
      actions.push({
        title: "Remove plugin",
        value: "remove",
        description: "DELETE /v1/plugins/library/:id (link only)",
      })
    }
    actions.push({
      title: "Inspect provenance & permissions",
      value: "inspect",
      description: `${entry.trust} · ${entry.review_provenance_valid ? "provenance valid" : "provenance invalid"}`,
    })

    openDialogSelect(dialog, {
      title: `${entry.id} v${entry.version}`,
      size: "large",
      options: actions,
      dismissOnSelect: false,
      onSelect: (option) => {
        if (option.value === "install") {
          confirmInteractiveInstall(entry, false)
        } else if (option.value === "update") {
          confirmInteractiveInstall(entry, true)
        } else if (option.value === "remove") {
          remove(entry.id)
        } else {
          openDialogAlert(dialog, {
            title: `Library · ${entry.id}`,
            message: formatLibraryEntryDetails(entry),
            confirmLabel: "back",
            onConfirm: reopenList,
            onCancel: reopenList,
          })
        }
      },
      onCancel: reopenList,
      footer: "Enter selects · Esc returns to Library",
    })
  }

  const openLibrary = async (filter = "") => {
    setComposerFocused(false)
    try {
      const catalog = await api.listLibraryPlugins()
      const show = (query: string, entryId?: string) => {
        openLibraryDialog(dialog, {
          catalogName: catalog.name,
          entries: catalog.entries,
          initialQuery: query,
          initialEntryId: entryId,
          onSelect: (entry, currentQuery) => openEntryActions(entry, () => show(currentQuery, entry.id)),
          onCancel: () => setComposerFocused(true),
        })
      }
      show(filter)
    } catch (error) {
      openDialogAlert(dialog, {
        title: "Plugin Library",
        message: error instanceof Error ? error.message : "could not load plugin library",
        onConfirm: () => setComposerFocused(true),
      })
    }
  }

  return { openLibrary, install, remove }
}
