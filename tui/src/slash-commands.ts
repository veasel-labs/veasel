export type SlashCategory = "guide" | "setup" | "skills" | "plugins" | "mcp" | "approvals" | "agents" | "session"

export type SlashCommand = {
  name: string
  description: string
  category: SlashCategory
  // Present when the command needs arguments; name completion stops after a trailing space.
  usage?: string
  /** Run on Enter even when the command also documents its arguments. */
  run?: boolean
}

export const slashCategoryLabels: Record<SlashCategory, string> = {
  guide: "guide",
  setup: "setup",
  skills: "skills",
  plugins: "plugins",
  mcp: "mcp",
  approvals: "review",
  agents: "agents",
  session: "session",
}

export function slashCategoryLabel(command: { category?: SlashCategory; name: string }): string {
  const category = command.category ?? slashCategoryForName(command.name)
  return slashCategoryLabels[category]
}

export function slashCategoryForName(name: string): SlashCategory {
  if (name.startsWith("/help")) return "guide"
  if (
    name === "/connect" ||
    name === "/models" ||
    name === "/effort" ||
    name === "/settings" ||
    name === "/theme" ||
    name === "/studios" ||
    name === "/doctor"
  ) {
    return "setup"
  }
  if (name.startsWith("/skill")) return "skills"
  if (name.startsWith("/plugin") || name.startsWith("/library")) return "plugins"
  if (name === "/mcp calls" || name.startsWith("/mcp call") || name.startsWith("/attention")) return "approvals"
  if (name.startsWith("/mcp")) return "mcp"
  if (name.startsWith("/patch") || name.startsWith("/command")) return "approvals"
  if (
    name.startsWith("/agent") ||
    name.startsWith("/delegate") ||
    name.startsWith("/teamwork") ||
    name.startsWith("/people") ||
    name.startsWith("/fleet")
  ) {
    return "agents"
  }
  return "session"
}

export type SlashArgument = {
  value: string
  description: string
}

// A completion list belongs to the session that requested it. Applying it
// after the user switches sessions would offer the previous session's skills,
// servers, edits, and commands.
export function slashContextApplies(requestedSessionId: string, activeSessionId: string | undefined): boolean {
  return activeSessionId === requestedSessionId
}

export type SlashCompletionContext = {
  skills?: SlashArgument[]
  pluginLinks?: SlashArgument[]
  libraryEntries?: SlashArgument[]
  installedLibraryEntries?: SlashArgument[]
  mcpServers?: SlashArgument[]
  configuredMcpServers?: SlashArgument[]
  mcpCalls?: SlashArgument[]
  patches?: SlashArgument[]
  commands?: SlashArgument[]
  themes?: SlashArgument[]
}

export type SlashSuggestion = SlashCommand & {
  insert: string
  run: boolean
}

export const slashCommands: SlashCommand[] = [
  { name: "/help", category: "guide", description: "Show the quick guide" },
  { name: "/help advanced", category: "guide", description: "Show full command syntax" },
  { name: "/connect", category: "setup", description: "Authenticate: paste an API key, save credentials, and pick a model" },
  { name: "/models", category: "setup", description: "Configure provider, model, endpoint, and output budget" },
  { name: "/effort", category: "setup", description: "Select or set per-session reasoning effort (default, none, minimal, low, medium, high, xhigh, max)", usage: "/effort [default|none|minimal|low|medium|high|xhigh|max]", run: true },
  { name: "/settings", category: "setup", description: "View or update live execution policy and runtime settings without restarting", usage: "/settings [key value|reset]", run: true },
  { name: "/theme", category: "setup", description: "List, switch, reload, or open TUI color themes (builtins plus ~/.config/veasel/themes JSON)", usage: "/theme <id|reload|open>" },
  { name: "/skills", category: "skills", description: "List discovered Skills; add text to filter (all tokens must match)" },
  { name: "/skill", category: "skills", description: "Enable, disable, or one-shot invoke a Skill", usage: "/skill on|off|run <source>/<skill>" },
  { name: "/plugins", category: "plugins", description: "List linked Agent Plugin packages with scope badges; add text to filter" },
  { name: "/plugin add", category: "plugins", description: "Link an absolute local plugin directory (optional --replace, --scope, --group, --project, --social-only)", usage: "/plugin add [--replace] [--scope global|group|project|social] [--group <id>] [--project <id>] [--social-only] <absolute-path>", run: true },
  { name: "/plugin scope", category: "plugins", description: "Update scope constraints on a managed plugin link", usage: "/plugin scope <name> [--scope global|group|project|social] [--group <id>] [--project <id>] [--social-only]" },
  { name: "/plugin remove", category: "plugins", description: "Remove a managed plugin link", usage: "/plugin remove <name>" },
  { name: "/library", category: "plugins", description: "Browse official Plugin Library catalog and provenance; add text to filter" },
  { name: "/library list", category: "plugins", description: "List official Plugin Library catalog entries; add text to filter" },
  { name: "/library install", category: "plugins", description: "Install a Plugin Library entry (optional --allow-community --accept-dangerous --update)", usage: "/library install <id> [--allow-community] [--accept-dangerous] [--update]" },
  { name: "/library remove", category: "plugins", description: "Remove an installed Plugin Library link", usage: "/library remove <id>" },
  { name: "/mcp", category: "mcp", description: "List MCP servers; add text to filter (stdio, trusted, name…)" },
  { name: "/mcp add", category: "mcp", description: "Open a guided flow or add a configured MCP server directly", usage: "/mcp add [user|project] stdio <name> <command> [args…]  or  /mcp add [user|project] http <name> <url>", run: true },
  { name: "/mcp remove", category: "mcp", description: "Remove a configured MCP server", usage: "/mcp remove [user|project] <name>", run: true },
  { name: "/mcp enable", category: "mcp", description: "Enable a configured MCP server", usage: "/mcp enable [user|project] <name>", run: true },
  { name: "/mcp disable", category: "mcp", description: "Disable a configured MCP server without deleting it", usage: "/mcp disable [user|project] <name>", run: true },
  { name: "/mcp trust", category: "mcp", description: "Trust an MCP server", usage: "/mcp trust <plugin>/<server>" },
  { name: "/mcp untrust", category: "mcp", description: "Stop trusting an MCP server", usage: "/mcp untrust <plugin>/<server>" },
  { name: "/mcp credentials", category: "mcp", description: "List named Streamable HTTP credentials (header names only; no secret values)" },
  { name: "/mcp credential", category: "mcp", description: "Set or remove a named MCP HTTP credential (Bearer headers, API keys)", usage: "/mcp credential set|remove …" },
  { name: "/mcp oauth", category: "mcp", description: "Authorize, complete, or refresh an MCP OAuth PKCE credential (no secrets shown)", usage: "/mcp oauth authorize|complete|refresh …" },
  { name: "/mcp calls", category: "approvals", description: "List MCP calls waiting for review" },
  { name: "/mcp call", category: "approvals", description: "Inspect, approve, or reject an MCP call", usage: "/mcp call show|approve|reject <id>" },
  { name: "/patches", category: "approvals", description: "List proposed file edits waiting for approval; add text to filter by path or status" },
  { name: "/patch", category: "approvals", description: "Show, approve, or reject a file edit", usage: "/patch show|approve|reject <id>" },
  { name: "/commands", category: "approvals", description: "List proposed shell commands waiting for approval; add text to filter by command or cwd" },
  { name: "/command", category: "approvals", description: "Show, approve, or reject a shell command", usage: "/command show|approve|reject <id>" },
  { name: "/history older", category: "session", description: "Load earlier messages in this session" },
  { name: "/runs", category: "session", description: "Browse durable execution history for this session" },
  { name: "/agents", category: "agents", description: "Inspect delegated agents, durable status, results, model, and usage" },
  { name: "/delegate", category: "agents", description: "Delegate a focused task with an optional role and provider/model override", usage: "/delegate [task]", run: true },
  { name: "/teamwork", category: "agents", description: "Launch or manage a multi-agent Teamwork team for a goal", usage: "/teamwork [--skip-interview] [prompt]", run: true },
  { name: "/usage", category: "session", description: "Browse provider-reported token usage by model across sessions" },
  { name: "/limits", category: "setup", description: "Inspect CLI provider rate-limit windows and token usage", run: true },
  { name: "/status", category: "session", description: "Show session, model, and connection status" },
  { name: "/map", category: "session", description: "Show the extractive workspace repository map; add text to hint ranking" },
  { name: "/fork", category: "session", description: "Fork this session: copy its history into a new session and switch to it" },
  { name: "/steer", category: "session", description: "Send a live mid-run steering directive to the active session", usage: "/steer <directive>", run: true },
  { name: "/board", category: "session", description: "Browse Ops Board issues (/v1/board/issues); optional project filter", usage: "/board [project-id]", run: true },
  { name: "/fleet", category: "agents", description: "List or launch organization shared fleets and squads (/v1/fleets)", usage: "/fleet [list|launch <id>]", run: true },
  { name: "/node", category: "session", description: "Inspect connected remote runner nodes (/v1/nodes)", usage: "/node [list]", run: true },
  { name: "/org", category: "session", description: "View active organization, teams, and RBAC role (/v1/orgs)", run: true },
  { name: "/studios", category: "setup", description: "Toggle Studio profiles (Creative, Social, Research) and start People sessions" },
  { name: "/doctor", category: "setup", description: "Inspect Studio Doctor checks (horneroctl, Kdenlive, Blender, FFmpeg, PXL)", usage: "/doctor [studio-id]", run: true },
  { name: "/intents", category: "session", description: "Inspect Persistent Intent Stack, pause/resume, or apply NL intent diffs", usage: "/intents [instruction]", run: true },
  { name: "/projects", category: "session", description: "Browse unified engineering, creative, and research projects (0-repo supported)", usage: "/projects [filter]" },
  { name: "/attention", category: "approvals", description: "Review unified Attention inbox: edits, CLI, MCP, QA, and social (/v1/attention)", usage: "/attention [kind]" },
  { name: "/people", category: "agents", description: "Inspect durable People collaborators and start active sessions" },
  { name: "/assistant", category: "session", description: "Open or focus the global Veasel Management Assistant" },
  { name: "/veasel", category: "session", description: "Alias for /assistant (global Veasel Management Assistant)" },
  { name: "/overview", category: "session", description: "Show Veasel live overview (assistant mode)" },
  { name: "/config", category: "setup", description: "Show redacted Veasel configuration (assistant mode)" },
  { name: "/sync-manifest", category: "session", description: "Export SQLite state to veasel.manifest.json (assistant mode)" },
  { name: "/reset", category: "session", description: "Reset the Veasel Management Assistant session (assistant mode)" },
]

export const maxSlashSuggestions = 6

const decisionChoices = [
  { value: "show", description: "Inspect before deciding" },
  { value: "approve", description: "Allow this one action" },
  { value: "reject", description: "Refuse without running it" },
]

type ChoiceSpec = { kind: "choice"; choices: SlashArgument[] }
type ValueSpec = { kind: "value"; values: (context: SlashCompletionContext) => SlashArgument[]; empty: string }
type ArgSpec = ChoiceSpec | ValueSpec

const builtinThemeChoices: SlashArgument[] = [
  { value: "mint", description: "Charcoal panels with mint accents - the Veasel product look" },
  { value: "ember", description: "Warm dark panels with amber focus cues" },
  { value: "slate", description: "Cool blue-gray workspace with steel accents" },
  { value: "mono", description: "High-contrast black and white with green only for status" },
  { value: "aurora", description: "Deep teal field with cyan highlights" },
  { value: "hornero-signal", description: "Signal Night slate canvas with Hornero Amber and phosphor cyan cues" },
  { value: "hornero-signal-day", description: "Signal Day paper canvas with Hornero Amber and deep teal cues" },
  { value: "day", description: "Light panels with mint accents for bright terminals" },
  { value: "contrast", description: "Near-black on white with strong status hues for high-contrast displays" },
]

const themeActionChoices: SlashArgument[] = [
  { value: "reload", description: "Rescan custom theme JSON without restarting the TUI" },
  { value: "open", description: "Create and show the user/workspace theme directories" },
]

const argumentSpecs: Record<string, ArgSpec[]> = {
  "/effort": [
    {
      kind: "choice",
      choices: [
        { value: "default", description: "Inherit harness / provider default reasoning effort" },
        { value: "none", description: "Disable extended reasoning / thinking" },
        { value: "minimal", description: "Minimal reasoning depth" },
        { value: "low", description: "Light reasoning for straightforward tasks" },
        { value: "medium", description: "Balanced reasoning depth and latency" },
        { value: "high", description: "Deep reasoning for complex engineering tasks" },
        { value: "xhigh", description: "Extra high reasoning for hardest problems" },
        { value: "max", description: "Maximum reasoning depth when supported" },
      ],
    },
  ],
  "/fleet": [
    {
      kind: "choice",
      choices: [
        { value: "list", description: "List shared fleets and squads" },
        { value: "launch", description: "Launch a shared fleet or squad by ID" },
      ],
    },
  ],
  "/node": [
    {
      kind: "choice",
      choices: [{ value: "list", description: "List registered remote runner nodes" }],
    },
  ],
  "/settings": [
    {
      kind: "choice",
      choices: [
        { value: "auto-edit", description: "Allow Auto-Edit (on | off)" },
        { value: "autonomous", description: "Allow Autonomous OS-sandboxed execution (on | off)" },
        { value: "default-policy", description: "Default session policy (ask | auto-edit | sandbox-auto)" },
        { value: "sandbox-network", description: "Shell sandbox network (deny | allow)" },
        { value: "sandbox-provider", description: "Sandbox backend (os | docker | podman | apple-container)" },
        { value: "mcp-sandbox", description: "MCP stdio sandbox (auto | off)" },
        { value: "architect-model", description: "Architect role model override (<model> | clear)" },
        { value: "editor-model", description: "Editor role model override (<model> | clear)" },
        { value: "prompt-caching", description: "Provider prompt caching (on | off)" },
        { value: "compaction-summarizer", description: "Session compaction summarizer (on | off)" },
        { value: "parent-tokens", description: "Parent token budget (0..10000000)" },
        { value: "child-tokens", description: "Child token budget (0..10000000)" },
        { value: "parent-usd", description: "Parent USD budget (0..1000)" },
        { value: "child-usd", description: "Child USD budget (0..1000)" },
        { value: "allow-unpriced", description: "Allow unpriced models under cost ceiling (on | off)" },
        { value: "lazy-mcp", description: "Lazy MCP tool discovery (on | off)" },
        { value: "lazy-threshold", description: "Lazy MCP discovery threshold (0..500)" },
        { value: "exthost", description: "Extension host runtime (auto | bun | node | disabled)" },
        { value: "legacy-skills", description: "Include legacy user skill roots (on | off)" },
        { value: "legacy-skill-sources", description: "Legacy skill sources allowlist (<csv> | all)" },
        { value: "reset", description: "Reset all live policy and runtime settings to defaults" },
      ],
    },
  ],
  "/theme": [
    {
      kind: "value",
      values: (context) => {
        // Prefer the live registry (includes reload/open + customs). Fall back
        // to builtins plus the fixed actions when context has not loaded yet.
        if (context.themes && context.themes.length > 0) return context.themes
        return [...themeActionChoices, ...builtinThemeChoices]
      },
      empty: "No themes are available",
    },
  ],
  "/skill": [
    {
      kind: "choice",
      choices: [
        { value: "on", description: "Enable a Skill for this session" },
        { value: "off", description: "Disable a Skill" },
        { value: "run", description: "One-shot invoke for the next turn only" },
      ],
    },
    { kind: "value", values: (context) => context.skills ?? [], empty: "No Skills are available yet" },
  ],
  "/plugin scope": [
    { kind: "value", values: (context) => context.pluginLinks ?? [], empty: "No managed plugin links yet" },
  ],
  "/plugin remove": [
    { kind: "value", values: (context) => context.pluginLinks ?? [], empty: "No managed plugin links yet" },
  ],
  "/library install": [
    { kind: "value", values: (context) => context.libraryEntries ?? [], empty: "No installable Library plugins loaded yet" },
  ],
  "/library remove": [
    { kind: "value", values: (context) => context.installedLibraryEntries ?? [], empty: "No installed Library plugins yet" },
  ],
  "/mcp add": [
    {
      kind: "choice",
      choices: [
        { value: "stdio", description: "Local process (bare command or absolute path); user scope" },
        { value: "http", description: "Streamable HTTP endpoint; user scope" },
        { value: "project", description: "Write under <workspace>/.veasel/mcp-servers.json" },
        { value: "user", description: "Write under VEASEL_DATA_DIR/mcp-servers.json" },
      ],
    },
  ],
  "/mcp remove": [
    {
      kind: "choice",
      choices: [
        { value: "user", description: "Remove from user-scope mcp-servers.json" },
        { value: "project", description: "Remove from project-scope .veasel/mcp-servers.json" },
      ],
    },
    { kind: "value", values: (context) => context.configuredMcpServers ?? [], empty: "No configured MCP servers yet" },
  ],
  "/mcp enable": [
    {
      kind: "choice",
      choices: [
        { value: "user", description: "Enable in user-scope mcp-servers.json" },
        { value: "project", description: "Enable in project-scope .veasel/mcp-servers.json" },
      ],
    },
    { kind: "value", values: (context) => context.configuredMcpServers ?? [], empty: "No configured MCP servers yet" },
  ],
  "/mcp disable": [
    {
      kind: "choice",
      choices: [
        { value: "user", description: "Disable in user-scope mcp-servers.json" },
        { value: "project", description: "Disable in project-scope .veasel/mcp-servers.json" },
      ],
    },
    { kind: "value", values: (context) => context.configuredMcpServers ?? [], empty: "No configured MCP servers yet" },
  ],
  "/mcp call": [
    { kind: "choice", choices: decisionChoices },
    { kind: "value", values: (context) => context.mcpCalls ?? [], empty: "No MCP calls are waiting" },
  ],
  "/mcp trust": [
    { kind: "value", values: (context) => context.mcpServers ?? [], empty: "No MCP servers are available" },
  ],
  "/mcp untrust": [
    { kind: "value", values: (context) => context.mcpServers ?? [], empty: "No MCP servers are available" },
  ],
  "/mcp credential": [
    {
      kind: "choice",
      choices: [
        { value: "set", description: "Upsert Header=value pairs (values never listed back)" },
        { value: "remove", description: "Delete a named credential" },
      ],
    },
  ],
  "/mcp oauth": [
    {
      kind: "choice",
      choices: [
        { value: "authorize", description: "Start PKCE authorize; open/copy the returned browser URL" },
        { value: "complete", description: "Finish with a loopback callback URL or state+code" },
        { value: "refresh", description: "Refresh a credential that stored a refresh token" },
      ],
    },
  ],
  "/patch": [
    { kind: "choice", choices: decisionChoices },
    { kind: "value", values: (context) => context.patches ?? [], empty: "No file edits are waiting" },
  ],
  "/command": [
    { kind: "choice", choices: decisionChoices },
    { kind: "value", values: (context) => context.commands ?? [], empty: "No shell commands are waiting" },
  ],
  "/teamwork": [
    {
      kind: "choice",
      choices: [
        { value: "status", description: "Inspect live Teamwork status for this session" },
        { value: "cancel", description: "Cancel the active Teamwork run" },
        { value: "stop", description: "Stop the active Teamwork run" },
        { value: "--skip-interview", description: "Skip scoping interview and launch immediately" },
        { value: "--fast", description: "Alias for --skip-interview" },
        { value: "--no-interview", description: "Alias for --skip-interview" },
      ],
    },
  ],
}

function normalize(input: string): string {
  return input.toLowerCase().replace(/\s+/g, " ").trimStart()
}

function asSuggestion(command: SlashCommand): SlashSuggestion {
  const insert = command.usage ? `${command.name} ` : command.name
  return { ...command, insert, run: command.run ?? !command.usage }
}

function activeArgumentCommand(query: string): SlashCommand | undefined {
  const matches = slashCommands.filter((command) =>
    command.usage && argumentSpecs[command.name] && (query === command.name || query.startsWith(`${command.name} `))
  )
  matches.sort((left, right) => right.name.length - left.name.length)
  return matches[0]
}

// Match description tokens so operators can find /connect via "key" or "auth",
// /theme via "color", /map via "repo", and pending edits via a path fragment.
// Substring-in-word matches are avoided ("repo" must not hit "provider").
function matchesDescription(description: string, needle: string): boolean {
  if (needle.length < 3) return false
  const tokens = description.toLowerCase().split(/[^a-z0-9._-]+/).filter(Boolean)
  return tokens.some((word) => {
    if (word === needle || word.startsWith(needle)) return true
    const stem = word.includes(".") ? word.slice(0, word.indexOf(".")) : word
    return stem === needle || stem.startsWith(needle)
  })
}

function filterArguments(values: SlashArgument[], typed: string): SlashArgument[] {
  const needle = typed.toLowerCase()
  if (!needle) return values
  const prefix = values.filter((value) => value.value.toLowerCase().startsWith(needle))
  const contains = values.filter((value) => !prefix.includes(value) && value.value.toLowerCase().includes(needle))
  const described = values.filter((value) =>
    !prefix.includes(value) && !contains.includes(value) && matchesDescription(value.description, needle)
  )
  return [...prefix, ...contains, ...described]
}

function argumentSuggestions(command: SlashCommand, rest: string, context: SlashCompletionContext): SlashSuggestion[] {
  const specs = argumentSpecs[command.name] ?? []
  const typed = rest.replace(/\s+/g, " ")
  const words = typed.trimEnd() === "" ? [] : typed.trimEnd().split(" ")
  const finished = typed.endsWith(" ") ? words : words.slice(0, -1)
  const spec = specs[finished.length]
  if (!spec) return []
  const partial = typed.endsWith(" ") ? "" : (words.at(-1) ?? "")
  const stem = [command.name, ...finished].join(" ")
  if (spec.kind === "choice") {
    return filterArguments(spec.choices, partial).map((choice) => {
      const more = specs.length > finished.length + 1
      return {
        name: `${stem} ${choice.value}`.replace(/\s+/g, " "),
        description: choice.description,
        category: command.category,
        insert: more ? `${stem} ${choice.value} ` : `${stem} ${choice.value}`,
        run: !more,
      }
    })
  }
  const matches = filterArguments(spec.values(context), partial)
  if (matches.length === 0) {
    if (partial) return []
    return [{
      name: stem,
      description: spec.empty,
      category: command.category,
      insert: `${stem} `,
      run: false,
    }]
  }
  return matches.map((value) => ({
    name: `${stem} ${value.value}`.replace(/\s+/g, " "),
    description: value.description,
    category: command.category,
    insert: `${stem} ${value.value}`,
    run: true,
  }))
}

// Returns commands or argument values matching a partially typed slash command.
export function slashSuggestions(
  input: string,
  commands: SlashCommand[] = slashCommands,
  context: SlashCompletionContext = {},
): SlashSuggestion[] {
  const query = normalize(input)
  if (!query.startsWith("/")) return []
  const argumentCommand = commands === slashCommands ? activeArgumentCommand(query) : undefined
  if (argumentCommand && query.startsWith(`${argumentCommand.name} `)) {
    return argumentSuggestions(argumentCommand, query.slice(argumentCommand.name.length + 1), context)
  }
  const trimmed = query.trimEnd()
  const prefix = commands.filter((command) => command.name.startsWith(trimmed))
  const needle = query.slice(1).trim()
  const contains = needle
    ? commands.filter((command) => !prefix.includes(command) && command.name.slice(1).includes(needle))
    : []
  // Description search only fills gaps: keep name matches exclusive when any exist
  // so /plugin does not also surface every command that mentions "plugin".
  const described = needle && prefix.length === 0 && contains.length === 0
    ? commands.filter((command) => matchesDescription(command.description, needle))
    : []
  const exact = prefix.filter((command) => command.name === trimmed)
  return [
    ...exact,
    ...prefix.filter((command) => !exact.includes(command)),
    ...contains,
    ...described,
  ].map(asSuggestion)
}

export function completeSlashCommand(command: { name: string; insert?: string; usage?: string }): string {
  if (command.insert) return command.insert
  return command.usage ? `${command.name} ` : command.name
}

export function runsOnAccept(command: { run?: boolean; usage?: string }): boolean {
  if (command.run !== undefined) return command.run
  return !command.usage
}

export function moveSuggestion(index: number, delta: number, count: number): number {
  if (count <= 0) return 0
  return (((index + delta) % count) + count) % count
}

// Home/End and page keys jump without wrapping past the list edges.
export function jumpSuggestion(index: number, count: number, where: "home" | "end" | "pageup" | "pagedown", page = maxSlashSuggestions): number {
  if (count <= 0) return 0
  if (where === "home") return 0
  if (where === "end") return count - 1
  if (where === "pageup") return Math.max(0, index - page)
  return Math.min(count - 1, index + page)
}

export function suggestionWindow(selected: number, count: number, size = maxSlashSuggestions): { start: number; end: number } {
  if (count <= size) return { start: 0, end: count }
  const start = Math.min(Math.max(0, selected - size + 1), count - size)
  return { start, end: start + size }
}

export function slashContextNeeded(input: string): boolean {
  const query = normalize(input)
  const command = activeArgumentCommand(query)
  return Boolean(command && query.startsWith(`${command.name} `))
}
