import { describe, expect, test } from "bun:test"
import {
  assistantLabel,
  messageBodySegments,
  noticeSegments,
  streamingCursor,
  systemLabel,
  toolLabel,
  transcriptPlainText,
  transcriptSegments,
  userLabel,
} from "./transcript"

const session = { title: "fix tests", directory: "/work/app" }

describe("transcriptSegments", () => {
  test("labels each turn with its role and tones the body to match", () => {
    const segments = transcriptSegments({
      session,
      messages: [
        { role: "user", content: "Why does CI fail?" },
        { role: "assistant", content: "The Windows job times out." },
      ],
    })
    expect(segments).toContainEqual({ text: userLabel, tone: "userLabel" })
    expect(segments).toContainEqual({ text: "  Why does CI fail?", tone: "userText" })
    expect(segments).toContainEqual({ text: assistantLabel, tone: "assistantLabel" })
    expect(segments).toContainEqual({ text: "  The Windows job times out.", tone: "assistantText" })
    expect(transcriptPlainText(segments)).toBe(
      "fix tests\n/work/app\n\n▸ You\n  Why does CI fail?\n\n◆ Veasel\n  The Windows job times out.",
    )
  })

  test("marks in-flight turns with a status and a streaming cursor", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [],
      pendingUserMessage: "add a test",
      streamingText: "Reading",
      streaming: true,
    }))
    expect(text).toBe(`▸ You  ·  sending\n  add a test\n\n◆ Veasel  ·  streaming…\n  Reading${streamingCursor}`)
  })

  test("keeps the streaming label when Markdown owns the live body", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [],
      streamingText: "# Heading\n\nbody",
      streaming: true,
      streamingBodyMode: "external",
    }))
    expect(text).toBe("◆ Veasel  ·  streaming…\n")
    expect(text).not.toContain("# Heading")
  })

  test("omits only the latest completed assistant body when Markdown owns it", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "older reply" },
        { role: "user", content: "again" },
        { role: "assistant", content: "# Done\n\nshipped" },
      ],
      assistantBodyMode: "external-latest",
    }))
    expect(text).toContain("  older reply")
    expect(text).toContain("◆ Veasel\n")
    expect(text).not.toContain("# Done")
    expect(text).not.toContain("shipped")
  })

  test("shows a cursor while streaming before the first token arrives", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [],
      streamingText: "",
      streaming: true,
    }))
    expect(text).toBe(`◆ Veasel  ·  streaming…\n  ${streamingCursor}`)
  })

  test("accepts an override streaming cursor for reduced-motion frames", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [],
      streamingText: "hi",
      streaming: true,
      streamingCursor: "·",
    }))
    expect(text).toBe("◆ Veasel  ·  streaming…\n  hi·")
  })

  test("labels an interrupted response as partial without a cursor", () => {
    const segments = transcriptSegments({ messages: [], streamingText: "half", streaming: false })
    expect(segments).toContainEqual({ text: "  ·  partial response", tone: "status" })
    expect(transcriptPlainText(segments)).toBe("◆ Veasel  ·  partial response\n  half")
  })

  test("shows the empty-state hint and the older-history hint", () => {
    expect(transcriptPlainText(transcriptSegments({ session, messages: [] }))).toContain(
      "Start with a question or describe a coding task.",
    )
    expect(transcriptPlainText(transcriptSegments({ messages: [{ role: "user", content: "hi" }], hasOlder: true }))).toEndWith(
      "/history older · load earlier messages",
    )
  })

  test("tones unified diff lines without dropping their markers", () => {
    const diff = "REVIEW\nsrc/main.v\n@@ -1 +1 @@\n context\n-old\n+new\n--- a/src/main.v\n+++ b/src/main.v"
    const segments = noticeSegments(diff)
    // Short -/+ pairs collapse to one side-by-side row when they fit.
    expect(transcriptPlainText(segments)).toBe(
      "REVIEW\nsrc/main.v\n@@ -1 +1 @@\n context\n-old │ +new\n--- a/src/main.v\n+++ b/src/main.v\n\n",
    )
    expect(segments).toContainEqual({ text: "-", tone: "diffRemove" })
    expect(segments).toContainEqual({ text: "old", tone: "diffRemove" })
    expect(segments).toContainEqual({ text: " │ ", tone: "diffMeta" })
    expect(segments).toContainEqual({ text: "+", tone: "diffAdd" })
    expect(segments).toContainEqual({ text: "new", tone: "diffAdd" })
    expect(segments).toContainEqual({ text: "@@ -1 +1 @@\n", tone: "diffMeta" })
    expect(segments).toContainEqual({ text: " context\n", tone: "diffContext" })
    expect(segments).toContainEqual({ text: "--- a/src/main.v\n", tone: "diffMeta" })
    expect(segments).toContainEqual({ text: "+++ b/src/main.v\n\n", tone: "diffMeta" })
    expect(noticeSegments("No workspace edit proposals.")).toEqual([
      { text: "No workspace edit proposals.\n\n", tone: "notice" },
    ])
  })

  test("keeps wide word-diff pairs stacked when they cannot fit side-by-side", () => {
    const left = `-${"x".repeat(40)}`
    const right = `+${"y".repeat(40)}`
    const notice = ["REVIEW", "@@ -1 +1 @@", left, right].join("\n")
    const segments = noticeSegments(notice, { cols: 50 })
    expect(transcriptPlainText(segments)).toBe(`${notice}\n\n`)
    expect(segments).not.toContainEqual({ text: " │ ", tone: "diffMeta" })
  })

  test("renders notices and can hide messages behind the help guide", () => {
    const segments = transcriptSegments({ notice: "VEASEL CODE / QUICK HELP", messages: [{ role: "user", content: "hi" }], showMessages: false })
    expect(transcriptPlainText(segments)).toBe("VEASEL CODE / QUICK HELP\n\n")
  })

  test("tones fenced code distinctly from surrounding prose", () => {
    const content = "Before\n```ts\nconst n = 1\n```\nAfter"
    const body = messageBodySegments(content, "assistantText")
    expect(body).toEqual([
      { text: "Before\n", tone: "assistantText" },
      { text: "```", tone: "codeFence" },
      { text: "ts", tone: "codeLang" },
      { text: "\n", tone: "codeFence" },
      { text: "const n = 1\n", tone: "codeBody" },
      { text: "```\n", tone: "codeFence" },
      { text: "After", tone: "assistantText" },
    ])
    const text = transcriptPlainText(transcriptSegments({
      messages: [{ role: "assistant", content }],
    }))
    expect(text).toBe(`◆ Veasel\n  Before\n  \`\`\`ts\n  const n = 1\n  \`\`\`\n  After`)
    expect(transcriptSegments({
      messages: [{ role: "assistant", content }],
    })).toContainEqual({ text: "ts", tone: "codeLang" })
  })

  test("tones markdown blockquotes without dropping the marker", () => {
    const content = "> note `x`\nbody"
    expect(messageBodySegments(content, "assistantText")).toEqual([
      { text: "> ", tone: "blockquote" },
      { text: "note ", tone: "blockquote" },
      { text: "`x`\n", tone: "inlineCode" },
      { text: "body", tone: "assistantText" },
    ])
    expect(transcriptPlainText(messageBodySegments(content, "assistantText"))).toBe(content)
  })

  test("tones inline code and bold spans without dropping markers", () => {
    const content = "Use `fmt` and **save** the file."
    expect(messageBodySegments(content, "assistantText")).toEqual([
      { text: "Use ", tone: "assistantText" },
      { text: "`fmt`", tone: "inlineCode" },
      { text: " and ", tone: "assistantText" },
      { text: "**save**", tone: "strong" },
      { text: " the file.", tone: "assistantText" },
    ])
    expect(transcriptPlainText(transcriptSegments({
      messages: [{ role: "assistant", content }],
    }))).toBe(`◆ Veasel\n  ${content}`)
  })

  test("tones list markers and markdown links in streamed prose", () => {
    const content = "- read [docs](https://example.com/docs)\n1. run `make`"
    expect(messageBodySegments(content, "assistantText")).toEqual([
      { text: "- ", tone: "listMarker" },
      { text: "read ", tone: "assistantText" },
      { text: "[docs](https://example.com/docs)\n", tone: "link" },
      { text: "1. ", tone: "listMarker" },
      { text: "run ", tone: "assistantText" },
      { text: "`make`", tone: "inlineCode" },
    ])
    expect(transcriptPlainText(messageBodySegments(content, "assistantText"))).toBe(content)
  })

  test("tones markdown headings without dropping hashes or inline spans", () => {
    const content = "## Fix `main.v`\nBody"
    expect(messageBodySegments(content, "assistantText")).toEqual([
      { text: "## ", tone: "heading" },
      { text: "Fix ", tone: "heading" },
      { text: "`main.v`\n", tone: "inlineCode" },
      { text: "Body", tone: "assistantText" },
    ])
    expect(transcriptPlainText(messageBodySegments(content, "assistantText"))).toBe(content)
  })

  test("keeps system and tool roles distinct from the operator", () => {
    const segments = transcriptSegments({
      messages: [
        { role: "system", content: "workspace tools available" },
        { role: "tool", content: "read src/main.v" },
      ],
    })
    expect(segments).toContainEqual({ text: systemLabel, tone: "systemLabel" })
    expect(segments).toContainEqual({ text: "  workspace tools available", tone: "systemText" })
    expect(segments).toContainEqual({ text: toolLabel, tone: "toolLabel" })
    expect(segments).toContainEqual({ text: "  read src/main.v", tone: "toolText" })
    expect(transcriptPlainText(segments)).not.toContain(userLabel)
  })

  test("indents every body line under the role label for visual hierarchy", () => {
    const text = transcriptPlainText(transcriptSegments({
      messages: [{ role: "assistant", content: "line one\nline two" }],
    }))
    expect(text).toBe("◆ Veasel\n  line one\n  line two")
  })

  test("renders live tool rows, subagent badges, and compaction/steering/teamwork notices", () => {
    const segments = transcriptSegments({
      messages: [{ role: "user", content: "Audit repo" }],
      liveNotices: [
        { kind: "compaction", text: "Context compacted (message_pressure) · 42 summarized, 16 kept" },
        { kind: "steering", text: "Steering applied mid-turn: focus on tests" },
        { kind: "teamwork", text: "Teamwork · Executing · running" },
      ],
      liveSubagents: [
        { runId: "sub-1", status: "running", detail: "Inspecting provider_cli_session.v" },
      ],
      liveTools: [
        {
          callId: "c1",
          toolName: "workspace_read_file",
          title: "workspace_read_file: provider.v",
          status: "running",
        },
        {
          callId: "c2",
          toolName: "Bash",
          title: "Bash: v test",
          status: "done",
          ok: true,
          preview: "1 passed",
        },
      ],
    })
    const plain = transcriptPlainText(segments)
    expect(plain).toContain("Context compacted (message_pressure)")
    expect(plain).toContain("Steering applied mid-turn: focus on tests")
    expect(plain).toContain("Teamwork · Executing · running")
    expect(plain).toContain("subagent sub-1 [running]")
    expect(plain).toContain("workspace_read_file · workspace_read_file: provider.v")
    expect(plain).toContain("Bash · Bash: v test")
    expect(plain).toContain("1 passed")
    expect(segments).toContainEqual({ text: "  ·  running", tone: "status" })
    expect(segments).toContainEqual({ text: "  ·  ok", tone: "status" })
    expect(segments).toContainEqual({ text: "  ·  subagent · running", tone: "status" })
    expect(segments).toContainEqual({ text: toolLabel, tone: "toolLabel" })
  })
})
