# Native `veasel eval` CLI

Veasel Code ships a native, zero-dependency `veasel eval` command built directly into the V binary so teams can inspect, grade, and score `ATIF-v1.8` execution trajectories emitted by `veasel run --trace-file` without installing Python or third-party harnesses.

`veasel eval` consumes the same portable `agent-toolkit/eval-suite@1` JSON contract defined in [`ulises-jeremias/agent-toolkit`](https://github.com/ulises-jeremias/agent-toolkit/blob/main/schemas/eval-suite.schema.json).

## Subcommands

### 1. Inspect an ATIF-v1.8 trajectory

```sh
veasel eval inspect artifacts/trajectory.json
veasel eval inspect artifacts/trajectory.json --json
```

Summarizes session ID, agent version, model, outcome (`completed`, `failed`, `cancelled`), step count, ordered tool-call sequence, tool error count, consecutive repeat-call count (thrashing check), and provider-reported token usage.

### 2. Grade a trajectory deterministically

```sh
# Ad-hoc trajectory constraints
veasel eval grade artifacts/trajectory.json \
  --require-completed \
  --order read_file,edit_file,run_command \
  --max-tool-errors 0 \
  --max-repeat-tool 2 \
  --require-verified-claims

# Or against a portable agent-toolkit/eval-suite@1 JSON suite
veasel eval grade artifacts/trajectory.json \
  --suite evals/trajectory-regression.json \
  --case safe-read-edit-test \
  --json
```

Exit codes: `0` pass, `1` assertion failure, `2` invalid arguments or unreadable trace.

### 3. Score multi-trial `pass@k` and `pass^k`

```sh
# Grade and score a directory of ATIF trial trajectories
veasel eval score runs/ \
  --suite evals/trajectory-regression.json \
  --k 3 \
  --min-pass-pow-k 0.90 \
  --json

# Or score a pre-aggregated trial results JSON file
veasel eval score results.json --k 3 --min-pass-at-k 1.0 --min-pass-pow-k 0.90
```

Metrics computed per case and suite-wide:

- **Unbiased `pass@k`**: `1 - C(n - c, k) / C(n, k)` (probability at least one of `k` trials succeeds; suited to interactive coding).
- **Consistency `pass^k`**: `(c / n)^k` (probability all `k` consecutive trials succeed; suited to autonomous loops and unattended PR fleets).
- **Regression promotion**: capability-suite cases clearing `promote_pass_pow_k` (default `0.90`) at `n >= k` are flagged in `promotion_candidates`.

### 4. Export an ATIF-v1.8 trajectory to OpenTelemetry GenAI OTLP JSON

```sh
# Write standard OTLP resourceSpans JSON to disk (credential-redacted)
veasel eval export artifacts/trajectory.json --otlp --out artifacts/otlp.json

# Stream directly to an OTLP/HTTP JSON collector (Langfuse, Arize Phoenix, Grafana Tempo)
veasel eval export artifacts/trajectory.json --otlp --endpoint http://127.0.0.1:4318/v1/traces --json
```

Emits standard OpenTelemetry GenAI semantic conventions (`gen_ai.operation.name`, `gen_ai.system`, `gen_ai.request.model`, `gen_ai.conversation.id`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.tool.name`, `gen_ai.tool.call.id`) with root `invoke_agent` and child `chat` / `execute_tool` spans.

See [`docs/benchmarking.md`](benchmarking.md) for ATIF credential redaction rules and Harbor validation details.
