import { describe, expect, test } from "bun:test"
import type { KeyEvent } from "@opentui/core"
import {
  extractSelectCategories,
  filterSelectOptions,
  formatSelectRowSegments,
  fuzzyScore,
  groupSelectOptions,
  moveSelectIndex,
  visibleCategoryTabs,
  type DialogSelectOption,
} from "./ui/dialog-select-filter"
import {
  listMatchStatus,
  listPageInfo,
  listPageStatus,
  scrollBoxMovement,
  type ScrollTarget,
} from "./ui/list-navigation"

const sample: DialogSelectOption[] = [
  { title: "Mint", value: "mint", category: "Builtin", searchText: "green" },
  { title: "Ember", value: "ember", category: "Builtin", searchText: "warm" },
  { title: "Custom dark", value: "custom", category: "Custom", description: "user theme" },
  { title: "Disabled", value: "nope", category: "Builtin", disabled: true, description: "install hint" },
]

describe("DialogSelect filter helpers", () => {
  test("fuzzyScore prefers exact and prefix matches", () => {
    expect(fuzzyScore("mint", "mint")).toBeGreaterThan(fuzzyScore("minty", "mint"))
    expect(fuzzyScore("minty", "mint")).toBeGreaterThan(fuzzyScore("xmint", "mint"))
    expect(fuzzyScore("ember", "zzz")).toBe(-1)
  })

  test("filterSelectOptions keeps disabled visible and ranks title hits", () => {
    expect(filterSelectOptions(sample, "").map((item) => item.value)).toEqual([
      "mint",
      "ember",
      "custom",
      "nope",
    ])
    expect(filterSelectOptions(sample, "mint").map((item) => item.value)).toEqual(["mint"])
    expect(filterSelectOptions(sample, "warm").map((item) => item.value)).toEqual(["ember"])
    expect(filterSelectOptions(sample, "custom").map((item) => item.value)).toEqual(["custom"])
    expect(filterSelectOptions(sample, "disabled").map((item) => item.value)).toEqual(["nope"])
  })

  test("filterSelectOptions supports remoteFilter, pinned rows, and category scoping", () => {
    const remoteItems: DialogSelectOption[] = [
      { title: "FAILED", value: "op-1", description: "Alpha project · gpt-test" },
      { title: "Load older executions…", value: "__load__", pinned: true },
    ]
    // remoteFilter preserves all server rows regardless of query text.
    expect(
      filterSelectOptions(remoteItems, "nonmatching-local-text", { remoteFilter: true }).map((i) => i.value),
    ).toEqual(["op-1", "__load__"])

    // Local filter still preserves pinned rows alongside matches.
    expect(filterSelectOptions(remoteItems, "alpha").map((i) => i.value)).toEqual(["op-1", "__load__"])
    expect(filterSelectOptions(remoteItems, "zzz").map((i) => i.value)).toEqual(["__load__"])

    // Category scoping keeps pinned rows and filters non-pinned by category.
    expect(filterSelectOptions(sample, "", { category: "Custom" }).map((i) => i.value)).toEqual(["custom"])
    expect(
      filterSelectOptions(
        [...sample, { title: "More…", value: "__more__", pinned: true }],
        "",
        { category: "Custom" },
      ).map((i) => i.value),
    ).toEqual(["custom", "__more__"])
  })

  test("extractSelectCategories and visibleCategoryTabs build single-line tab strips", () => {
    expect(extractSelectCategories(sample)).toEqual(["Builtin", "Custom"])
    const single = visibleCategoryTabs(["OnlyOne"], 0, 50)
    expect(single.tabs.length).toBe(2)

    const many = Array.from({ length: 12 }, (_, i) => `Category-${i}`)
    const windowed = visibleCategoryTabs(many, 6, 36)
    expect(windowed.hasLeft).toBe(true)
    expect(windowed.hasRight).toBe(true)
    expect(windowed.tabs.some((tab) => tab.index === 6 && tab.active)).toBe(true)
  })

  test("formatSelectRowSegments combines description and footer without crushing either", () => {
    const both = formatSelectRowSegments(
      {
        title: "COMPLETED",
        description: "Alpha project · openai/gpt-test · 2026-10-21 10:00:00 · run-1",
        footer: "20 in · 8 out",
      },
      66,
      false,
      false,
    )
    expect(both.title).toBe("COMPLETED")
    expect(both.detail).toContain("Alpha project")
    expect(both.detail).toContain("20 in · 8 out")

    const mcp = formatSelectRowSegments(
      {
        title: "filesystem",
        description: "Connected",
        footer: "stdio · project",
      },
      66,
      false,
      false,
    )
    expect(mcp.title).toBe("filesystem")
    expect(mcp.detail).toBe("Connected · stdio · project")

    const compactRow = formatSelectRowSegments(
      {
        title: "Long model title",
        description: "desc",
        footer: "badge",
      },
      32,
      true,
      true,
    )
    expect(compactRow.detail).toBe("")
  })

  test("groupSelectOptions preserves categories unless flat", () => {
    const all = filterSelectOptions(sample, "")
    expect(groupSelectOptions(all)).toEqual([
      [
        "Builtin",
        [
          { title: "Mint", value: "mint", category: "Builtin", searchText: "green" },
          { title: "Ember", value: "ember", category: "Builtin", searchText: "warm" },
          { title: "Disabled", value: "nope", category: "Builtin", disabled: true, description: "install hint" },
        ],
      ],
      [
        "Custom",
        [{ title: "Custom dark", value: "custom", category: "Custom", description: "user theme" }],
      ],
    ])
    expect(groupSelectOptions(all, true)).toEqual([["", all]])
  })

  test("moveSelectIndex wraps", () => {
    expect(moveSelectIndex(0, 3, -1)).toBe(2)
    expect(moveSelectIndex(2, 3, 1)).toBe(0)
    expect(moveSelectIndex(1, 3, 1)).toBe(2)
  })
})

describe("list navigation pagination and scrollBoxMovement helpers", () => {
  test("listPageInfo, listPageStatus, and listMatchStatus format Page A/B", () => {
    expect(listPageInfo(0, 25, 10)).toEqual({ page: 1, totalPages: 3 })
    expect(listPageInfo(10, 25, 10)).toEqual({ page: 2, totalPages: 3 })
    expect(listPageInfo(24, 25, 10)).toEqual({ page: 3, totalPages: 3 })
    expect(listPageStatus(12, 25, 10)).toBe("Page 2/3")
    expect(listMatchStatus(12, 25, 10)).toBe("25 matches · 13/25 · Page 2/3")
    expect(listMatchStatus(0, 3, 10)).toBe("3 matches · 1/3")
    expect(listMatchStatus(0, 1, 10)).toBe("1 match")
  })

  test("scrollBoxMovement handles arrows, paging, Home/End, keypad, and modifier guards", () => {
    const ops: string[] = []
    const target: ScrollTarget = {
      scrollBy: (delta) => ops.push(`by:${delta}`),
      scrollTo: (pos) => ops.push(`to:${pos === Number.MAX_SAFE_INTEGER ? "end" : pos}`),
    }
    const mkKey = (name: string, mods: Partial<KeyEvent> = {}) => {
      let prevented = false
      const key = {
        name,
        ctrl: false,
        meta: false,
        shift: false,
        option: false,
        super: false,
        preventDefault: () => { prevented = true },
        ...mods,
      } as unknown as KeyEvent
      return { key, wasPrevented: () => prevented }
    }

    for (const [name, expected] of [
      ["up", "by:-1"],
      ["kpdown", "by:1"],
      ["ppage", "by:-8"],
      ["npage", "by:8"],
      ["home", "to:0"],
      ["kpend", "to:end"],
    ] as const) {
      const { key, wasPrevented } = mkKey(name)
      expect(scrollBoxMovement(key, target, 8)).toBe(true)
      expect(wasPrevented()).toBe(true)
      expect(ops.at(-1)).toBe(expected)
    }

    // Modified keys are ignored so Ctrl/Shift chords are preserved.
    const modified = mkKey("down", { ctrl: true })
    expect(scrollBoxMovement(modified.key, target, 8)).toBe(false)
    expect(modified.wasPrevented()).toBe(false)
  })
})
