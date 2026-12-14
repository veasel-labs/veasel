import { describe, expect, test } from "bun:test"
import {
  defaultToastDurationMs,
  toastBorderColor,
  toastVariantLabel,
} from "./ui/toast"
import { themes } from "../themes"

describe("Solid toast helpers", () => {
  test("maps variants to obsidian default status / brand borders", () => {
    expect(toastBorderColor("info")).toBe(themes.obsidian.brand)
    expect(toastBorderColor("success")).toBe(themes.obsidian.statusOk)
    expect(toastBorderColor("warning")).toBe(themes.obsidian.statusWarn)
    expect(toastBorderColor("error")).toBe(themes.obsidian.statusError)
  })

  test("labels variants for screen-reader-friendly chrome", () => {
    expect(toastVariantLabel("info")).toBe("info")
    expect(toastVariantLabel("success")).toBe("ok")
    expect(toastVariantLabel("warning")).toBe("warn")
    expect(toastVariantLabel("error")).toBe("error")
  })

  test("defaults duration to five seconds", () => {
    expect(defaultToastDurationMs).toBe(5000)
  })
})
