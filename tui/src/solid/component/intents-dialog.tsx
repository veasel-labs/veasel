/** @jsxImportSource @opentui/solid */
import type { ApiIntent, ApiIntentDiffPreview } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { openDialogAlert } from "../ui/dialog-alert"
import { openDialogConfirm } from "../ui/dialog-confirm"
import { openDialogPrompt } from "../ui/dialog-prompt"
import { openDialogSelect } from "../ui/dialog-select"

export type IntentsDialogProps = {
  intents: ApiIntent[]
  onTogglePause: (intent: ApiIntent) => void
  onParseDiff: (instruction: string, intentId?: string) => Promise<ApiIntentDiffPreview>
  onApplyDiff: (intentId: string, instruction: string) => Promise<void>
  onError: (message: string) => void
  onCancel?: () => void
}

export function openIntentsDialog(
  dialog: ReturnType<typeof useDialog>,
  props: IntentsDialogProps,
) {
  const nlActionOption = {
    title: "+ Parse & apply natural-language intent diff…",
    value: "__nl_diff__",
    category: "Actions",
    description: "Preview deterministic intent diff via POST /v1/intents/parse-diff before applying",
    searchText: "parse diff natural language instruction modify intent",
  }

  const intentOptions = props.intents.map((intent) => ({
    title: `[${intent.status}] P${intent.priority} · ${intent.title}`,
    value: `intent:${intent.id}`,
    category: "Persistent Intents (Enter toggles pause/resume)",
    description: `${intent.kind}/${intent.scope} · ${intent.natural_language_spec}`,
    searchText: `${intent.id} ${intent.title} ${intent.kind} ${intent.scope} ${intent.status} ${intent.natural_language_spec}`,
  }))

  openDialogSelect(dialog, {
    title: "Persistent Intent Stack",
    placeholder: "Filter intents or choose NL diff…",
    dismissOnSelect: false,
    options: [nlActionOption, ...intentOptions],
    onSelect: (option) => {
      if (option.value === "__nl_diff__") {
        const defaultTarget = props.intents[0]?.id
        openDialogPrompt(dialog, {
          title: "Natural-Language Intent Instruction",
          description: "Describe the rule/cadence/budget change to preview before applying:",
          placeholder: "e.g. pause social posting and cap max daily posts to 1",
          confirmLabel: "Preview Diff",
          onCancel: props.onCancel,
          onConfirm: (instruction) => {
            const trimmed = instruction.trim()
            if (!trimmed) return false
            void (async () => {
              try {
                const preview = await props.onParseDiff(trimmed, defaultTarget)
                const diffText = [
                  `Summary: ${preview.summary}`,
                  ...preview.diff.map((line) => `  ${line}`),
                  ...(preview.warnings.length > 0 ? [`Warnings: ${preview.warnings.join("; ")}`] : []),
                ].join("\n")

                if (!preview.intent_id) {
                  openDialogAlert(dialog, {
                    title: "Intent Diff Preview",
                    message: `${diffText}\n\n(No target intent_id matched; specify or create an intent first.)`,
                    onConfirm: props.onCancel,
                  })
                  return
                }

                openDialogConfirm(dialog, {
                  title: "Apply Intent Diff?",
                  message: diffText,
                  label: { confirm: "Apply Diff", cancel: "Cancel" },
                  onConfirm: () => {
                    void props.onApplyDiff(preview.intent_id!, trimmed)
                  },
                  onCancel: props.onCancel,
                })
              } catch (error) {
                props.onError(error instanceof Error ? error.message : "Failed to parse intent diff")
                props.onCancel?.()
              }
            })()
            return false
          },
        })
        return
      }

      if (option.value.startsWith("intent:")) {
        const id = option.value.slice("intent:".length)
        const intent = props.intents.find((item) => item.id === id)
        if (intent) props.onTogglePause(intent)
      }
    },
    onCancel: props.onCancel,
  })
}
