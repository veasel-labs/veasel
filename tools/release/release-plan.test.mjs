import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyChanges, classifyCommits, nextPrerelease } from "./release-plan.mjs";

test("only feature, fix, performance, and breaking commits trigger versions", () => {
  assert.equal(classifyCommits(["docs: clarify providers", "ci: lint workflows"]), null);
  assert.equal(classifyCommits(["fix: retry a timed out read"]), "patch");
  assert.equal(classifyCommits(["security: reject a provider redirect"]), "patch");
  assert.equal(classifyCommits(["perf(store): add the message index"]), "patch");
  assert.equal(classifyCommits(["feat: add a repository browser"]), "minor");
  assert.equal(classifyCommits(["feat(api)!: remove the preview endpoint"]), "major");
  assert.equal(
    classifyCommits(["feat: add session search\n\nBREAKING CHANGE: session IDs change"]),
    "major",
  );
});

test("runtime code changes still release when a squash title has a non-release prefix", () => {
  assert.equal(classifyChanges(["docs: add status badges"], ["api.v"]), "patch");
  assert.equal(classifyChanges(["docs: clarify providers"], ["docs/providers.md"]), null);
  assert.equal(classifyChanges(["ci: update workflow"], [".github/workflows/ci.yml"]), null);
  assert.equal(classifyChanges(["feat: add repository tools"], ["api.v"]), "minor");
  assert.equal(classifyChanges(["fix: guard session updates"], ["api.v"]), "patch");
  assert.equal(classifyChanges(["docs: explain tests"], ["api_test.v"]), null);
  // Desktop source is a shipped runtime surface: it releases even when the
  // squash title carries a non-release prefix, but desktop tests do not.
  assert.equal(classifyChanges(["ci: update desktop"], ["desktop/src-vulpi/main.v"]), "patch");
  assert.equal(classifyChanges(["ci: update desktop"], ["desktop/src-vulpi/harness_test.v"]), null);
  assert.equal(classifyChanges(["docs: desktop notes"], ["desktop/src/data/focus.tsx"]), "patch");
  assert.equal(classifyChanges(["ci: update desktop"], ["desktop/src/data/focus.test.ts"]), null);
});

test("prerelease increments follow the V module's current semantic version", () => {
  assert.equal(nextPrerelease("0.1.0", "patch"), "0.1.1-next.0");
  assert.equal(nextPrerelease("0.1.0", "minor"), "0.2.0-next.0");
  assert.equal(nextPrerelease("0.1.0", "major"), "1.0.0-next.0");
  assert.equal(nextPrerelease("0.2.0-next.0", "minor"), "0.3.0-next.0");
  assert.throws(() => nextPrerelease("invalid", "patch"), /Invalid release input/);
});
