import { describe, expect, test } from "bun:test"
import type { ApiLibraryEntry } from "./api-client"
import {
  buildLibraryInstallCommand,
  filterLibraryEntries,
  formatLibraryEntryDetails,
  formatLibraryEntryLines,
  formatLibraryInstallError,
  formatLibraryProvenanceStatus,
  hasDangerousLibraryPermissions,
  libraryEntryNeedsOptIn,
  libraryVisibleRange,
} from "./library-catalog"

const sampleEntries: ApiLibraryEntry[] = [
  {
    id: "review-tools",
    version: "1.2.0",
    license: "MIT",
    trust: "first-party",
    review: "approved",
    installable: true,
    installable_reason: "",
    opt_in_required: false,
    permissions_summary: "shell=none network=none mcp=none hooks=none dangerous_permissions=none",
    installed: true,
    review_provenance_valid: true,
  },
  {
    id: "community-fs",
    version: "0.4.0",
    license: "Apache-2.0",
    trust: "community",
    review: "approved",
    installable: true,
    installable_reason: "",
    opt_in_required: true,
    permissions_summary: "shell=git network=none mcp=none hooks=none dangerous_permissions=filesystem_write",
    installed: false,
    review_provenance_valid: true,
  },
  {
    id: "unverified-ext",
    version: "0.1.0",
    license: "MIT",
    trust: "verified",
    review: "approved",
    installable: false,
    installable_reason: "approved external source is missing valid review provenance",
    opt_in_required: false,
    permissions_summary: "shell=none network=none mcp=none hooks=none dangerous_permissions=none",
    installed: false,
    review_provenance_valid: false,
  },
]

describe("library-catalog helpers", () => {
  test("detects dangerous permissions and opt-in requirements", () => {
    expect(hasDangerousLibraryPermissions(sampleEntries[0]!)).toBe(false)
    expect(hasDangerousLibraryPermissions(sampleEntries[1]!)).toBe(true)
    expect(libraryEntryNeedsOptIn(sampleEntries[0]!)).toEqual({ community: false, dangerous: false })
    expect(libraryEntryNeedsOptIn(sampleEntries[1]!)).toEqual({ community: true, dangerous: true })
  })

  test("filters entries by id, trust, provenance, installable reason, and installed state", () => {
    expect(filterLibraryEntries(sampleEntries, "")).toHaveLength(3)
    expect(filterLibraryEntries(sampleEntries, "installed").map((e) => e.id)).toEqual(["review-tools"])
    expect(filterLibraryEntries(sampleEntries, "community filesystem_write").map((e) => e.id)).toEqual(["community-fs"])
    expect(filterLibraryEntries(sampleEntries, "provenance invalid").map((e) => e.id)).toEqual(["unverified-ext"])
  })

  test("formats entry lines and details cleanly", () => {
    expect(formatLibraryProvenanceStatus(sampleEntries[0]!)).toBe("provenance valid · installable")
    expect(formatLibraryProvenanceStatus(sampleEntries[2]!)).toBe(
      "provenance invalid · blocked: approved external source is missing valid review provenance",
    )
    const lines = formatLibraryEntryLines(sampleEntries[0]!)
    expect(lines.header).toContain("review-tools")
    expect(lines.header).toContain("[installed]")
    expect(lines.status).toContain("trust: first-party")
    expect(lines.status).toContain("provenance valid")
    expect(lines.permissions).toContain("dangerous_permissions=none")
    const details = formatLibraryEntryDetails(sampleEntries[1]!)
    expect(details).toContain("Community opt-in required: yes (--allow-community)")
    expect(details).toContain("Dangerous permissions: yes (--accept-dangerous)")
  })

  test("reports required opt-in flags on gating errors without altering attempted flags", () => {
    const communityError = formatLibraryInstallError(
      "community-fs",
      new Error("HTTP 400: library entry `community-fs` is a community plugin and requires explicit opt-in"),
      { allow_community: false, accept_dangerous: false, update: false },
    )
    expect(communityError.message).toContain("--allow-community")
    expect(communityError.message).toContain("/library install community-fs --allow-community")
    expect(communityError.message).not.toContain("--accept-dangerous")

    const dangerousError = formatLibraryInstallError(
      "community-fs",
      new Error("HTTP 400: library entry `community-fs` declares dangerous permissions and requires explicit acknowledgement"),
      { allow_community: true, accept_dangerous: false, update: true },
    )
    expect(dangerousError.message).toContain("--accept-dangerous")
    expect(dangerousError.message).toContain("/library install community-fs --allow-community --accept-dangerous --update")

    expect(buildLibraryInstallCommand("demo", { allow_community: true, update: true })).toBe(
      "/library install demo --allow-community --update",
    )
  })

  test("computes visible range keeping selected entry on screen", () => {
    const range = libraryVisibleRange(sampleEntries, 2, 66, 6)
    expect(range.start).toBeLessThanOrEqual(2)
    expect(range.end).toBeGreaterThan(2)
  })
})
