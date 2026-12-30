/** @jsxImportSource @opentui/solid */
import {
  CANONICAL_REASONING_EFFORTS,
  formatReasoningEffortLabel,
  normalizeReasoningEffort,
  safeModelCatalogText,
  type CanonicalReasoningEffort,
  type ReasoningEffort,
} from "../../model-providers"
import type { useDialog } from "../ui/dialog"
import { openDialogSelect } from "../ui/dialog-select"
import type { DialogSelectOption } from "../ui/dialog-select-filter"

export type EffortDialogProps = {
  /** Supported non-empty effort levels for the active harness/provider/model. */
  efforts?: string[]
  /** Current reasoning effort (`""` or canonical value). */
  current?: string
  /** Optional provider / harness name shown in the dialog title. */
  providerName?: string
  /** Optional model name shown in the dialog footer. */
  modelName?: string
  onSelect: (effort: ReasoningEffort) => void
  onCancel?: () => void
}

const EFFORT_DESCRIPTIONS: Record<CanonicalReasoningEffort, string> = {
  none: "Disable extended reasoning / thinking",
  minimal: "Fastest response with minimal reasoning tokens",
  low: "Light reasoning for straightforward tasks",
  medium: "Balanced reasoning depth and latency",
  high: "Deep reasoning for complex engineering tasks",
  xhigh: "Extra high reasoning for hardest problems",
  max: "Maximum reasoning depth when supported",
}

const DEFAULT_EFFORTS: CanonicalReasoningEffort[] = ["low", "medium", "high"]

/** Build DialogSelect options with Default first followed by supported effort levels. */
export function effortOptions(
  efforts?: string[],
  current?: string,
): DialogSelectOption<ReasoningEffort>[] {
  const seen = new Set<CanonicalReasoningEffort>()
  for (const raw of efforts ?? []) {
    const normalized = normalizeReasoningEffort(raw)
    if (normalized) seen.add(normalized)
  }
  if (seen.size === 0) {
    for (const fallback of DEFAULT_EFFORTS) seen.add(fallback)
  }
  const normalizedCurrent = normalizeReasoningEffort(current) ?? ""
  if (normalizedCurrent) seen.add(normalizedCurrent)

  const ordered = CANONICAL_REASONING_EFFORTS.filter((level) => seen.has(level))

  return [
    {
      title: "Default",
      value: "",
      description: "Inherit harness / provider default reasoning effort",
      searchText: "default inherit auto clear reset",
    },
    ...ordered.map((level) => ({
      title: formatReasoningEffortLabel(level),
      value: level as ReasoningEffort,
      description: EFFORT_DESCRIPTIONS[level],
      searchText: `${level} ${formatReasoningEffortLabel(level)} ${EFFORT_DESCRIPTIONS[level]}`,
    })),
  ]
}

export function openEffortDialog(
  dialog: ReturnType<typeof useDialog>,
  props: EffortDialogProps,
) {
  const current = normalizeReasoningEffort(props.current) ?? ""
  const cleanProvider = props.providerName ? safeModelCatalogText(props.providerName).trim() : ""
  const cleanModel = props.modelName ? safeModelCatalogText(props.modelName).trim() : ""
  const title = cleanProvider
    ? `Select reasoning effort · ${cleanProvider}`
    : "Select reasoning effort"
  const footer = cleanModel
    ? `Model: ${cleanModel} · Enter applies to this session · Esc cancels`
    : "Enter applies to this session · Esc cancels"

  openDialogSelect<ReasoningEffort>(dialog, {
    title,
    placeholder: "Filter reasoning effort…",
    current,
    flatOnFilter: true,
    options: effortOptions(props.efforts, current),
    footer,
    onSelect: (option) => {
      props.onSelect(option.value)
    },
    onCancel: props.onCancel,
  })
}
