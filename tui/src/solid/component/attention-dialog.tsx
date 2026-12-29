/** @jsxImportSource @opentui/solid */
import type { ApiAttentionItem } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { openDialogConfirm } from "../ui/dialog-confirm"
import { openDialogSelect } from "../ui/dialog-select"

export type AttentionDialogProps = {
  items: ApiAttentionItem[]
  onDecide: (item: ApiAttentionItem, decision: "approve" | "reject") => void
  onCancel?: () => void
}

export function openAttentionDialog(
  dialog: ReturnType<typeof useDialog>,
  props: AttentionDialogProps,
) {
  const options = props.items.map((item) => {
    const rev = item.revision_hash ? ` · rev:${item.revision_hash.slice(0, 8)}` : ""
    const inv = item.invalidated_reason ? ` · INVALIDATED:${item.invalidated_reason}` : ""
    return {
      title: `[${item.kind}] ${item.title}`,
      value: item.id,
      category: "Pending Attention (Enter to review)",
      description: `${item.summary}${rev}${inv}`,
      searchText: `${item.id} ${item.kind} ${item.title} ${item.summary} ${item.project_id ?? ""}`,
    }
  })

  openDialogSelect(dialog, {
    title: "Attention Inbox",
    placeholder: "Filter pending approvals, QA gates, feedback, and dispatches…",
    size: "large",
    dismissOnSelect: false,
    options,
    onSelect: (option) => {
      const target = props.items.find((item) => item.id === option.value)
      if (!target) return
      const details = [
        `Kind: ${target.kind}`,
        `Scope: ${target.scope_id}`,
        target.project_id ? `Project: ${target.project_id}` : "",
        target.revision_hash ? `Revision hash: ${target.revision_hash}` : "",
        target.invalidated_reason ? `Warning: invalidated (${target.invalidated_reason})` : "",
        "",
        target.summary,
      ]
        .filter(Boolean)
        .join("\n")

      openDialogConfirm(dialog, {
        title: `Decide: ${target.title}`,
        message: details,
        stacked: true,
        size: "large",
        label: { confirm: "Approve", cancel: "Reject" },
        onConfirm: () => props.onDecide(target, "approve"),
        onCancel: () => props.onDecide(target, "reject"),
      })
    },
    onCancel: props.onCancel,
  })
}
