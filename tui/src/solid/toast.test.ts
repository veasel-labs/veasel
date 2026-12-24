import { describe, expect, test } from "bun:test"
import {
  defaultToastDurationMs,
  toastBorderColor,
  toastVariantLabel,
} from "./ui/toast"
import { defaultThemeId, themes } from "../themes"

describe("Solid toast helpers", () => {
  test("maps variants to default theme status / brand borders", () => {
    const activeDefault = themes[defaultThemeId]
    expect(toastBorderColor("info")).toBe(activeDefault.brand)
    expect(toastBorderColor("success")).toBe(activeDefault.statusOk)
    expect(toastBorderColor("warning")).toBe(activeDefault.statusWarn)
    expect(toastBorderColor("error")).toBe(activeDefault.statusError)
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
