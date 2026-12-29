/** @jsxImportSource @opentui/solid */
import type { ApiStudioDoctorCheck, ApiStudioDoctorReport } from "../../api-client"
import type { useDialog } from "../ui/dialog"
import { openDialogAlert } from "../ui/dialog-alert"
import { openDialogSelect } from "../ui/dialog-select"

export type DoctorDialogProps = {
  report: ApiStudioDoctorReport
  onCancel?: () => void
}

export function openDoctorDialog(
  dialog: ReturnType<typeof useDialog>,
  props: DoctorDialogProps,
) {
  const horneroOption = {
    title: `[horneroctl] ${props.report.hornero?.available ? (props.report.hornero.ok ? "ready" : "warn") : "unavailable"}`,
    value: "__hornero__",
    category: "HorneroOS Delegation",
    description: props.report.hornero?.message || "Optional host check delegation (gracefully degrades when absent)",
    searchText: "horneroctl delegation hornero",
  }

  const checkOptions = props.report.checks.map((check: ApiStudioDoctorCheck) => ({
    title: `[${check.state}] ${check.id}`,
    value: `check:${check.id}`,
    category: `${check.category.toUpperCase()} checks`,
    description: check.remediation ? `${check.detail} · Fix: ${check.remediation}` : check.detail,
    searchText: `${check.id} ${check.category} ${check.state} ${check.detail} ${check.path ?? ""} ${check.remediation ?? ""}`,
  }))

  openDialogSelect(dialog, {
    title: `Doctor · ${props.report.studio_id}`,
    placeholder: "Filter doctor checks (ffmpeg, kdenlive, blender, pxl, hornero)…",
    size: "large",
    footer: `Overall: ${props.report.overall_state} · Enter inspects · Esc closes`,
    dismissOnSelect: false,
    options: [horneroOption, ...checkOptions],
    onSelect: (option) => {
      if (option.value === "__hornero__") {
        openDialogAlert(dialog, {
          title: "HorneroOS Delegation",
          message:
            props.report.hornero?.message ||
            (props.report.hornero?.available
              ? "horneroctl is available and integrated."
              : "horneroctl not found; native studio binary and MCP checks remain active."),
          stacked: true,
          size: "large",
        })
        return
      }
      const id = option.value.slice("check:".length)
      const check = props.report.checks.find((item) => item.id === id)
      if (!check) return
      const lines = [
        `Check: ${check.id}`,
        `Category: ${check.category}`,
        `State: ${check.state}`,
        check.path ? `Path: ${check.path}` : "",
        `Detail: ${check.detail}`,
        check.remediation ? `Remediation: ${check.remediation}` : "",
        check.requires_sudo ? "Note: remediation requires manual elevated install." : "",
      ].filter(Boolean)
      openDialogAlert(dialog, {
        title: `Doctor · ${check.id}`,
        message: lines.join("\n"),
        stacked: true,
        size: "large",
      })
    },
    onCancel: props.onCancel,
  })
}
