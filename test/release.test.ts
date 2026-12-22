import { expect, test } from "bun:test"
import { planRelease } from "../scripts/release.mjs"

test.each([
  [["docs: explain setup", "chore: update dependencies"], undefined],
  [["fix(gui): restore previews", "perf: compress styles"], "0.3.2"],
  [["feat: search titles", "fix: preserve filters"], "0.4.0"],
  [["feat(gui)!: change the preview contract", "feat: search titles"], "1.0.0"],
  [["refactor: change format\n\nBREAKING CHANGE: migrate saved files"], "1.0.0"],
] as const)("picks the highest release required by %j", (messages, expected) => {
  expect(planRelease("0.3.1", messages)?.version).toBe(expected)
})

test("release notes group user-facing changes and omit maintenance commits", () => {
  const plan = planRelease("1.2.3", ["fix: restore files", "chore: lint", "feat(gui): search drafts"])
  expect(plan?.notes).toBe("### Features\n\n- search drafts\n\n### Fixes\n\n- restore files")
})
