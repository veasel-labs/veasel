/** @jsxImportSource @opentui/solid */
import type { SkillCatalogEntry } from "../../skill-autocomplete"
import type { useDialog } from "../ui/dialog"
import { openDialogSelect } from "../ui/dialog-select"

export type SkillDialogProps = {
  skills: SkillCatalogEntry[]
  onSelect: (skill: SkillCatalogEntry) => void
}

/** Extract source prefix (before `/`) into a category for Tab filtering. */
export function skillSourceCategory(key: string): string | undefined {
  const slash = key.indexOf("/")
  if (slash <= 0) return undefined
  return key.slice(0, slash).trim() || undefined
}

/** Demo skill catalog for Solid shell / tests. */
export function demoSkills(): SkillCatalogEntry[] {
  return [
    {
      key: "code-review",
      description: "Review the current diff with severity-ranked findings",
    },
    {
      key: "tdd-guide",
      description: "Drive red-green-refactor for the focused change",
    },
    {
      key: "docs-generator",
      description: "Generate README / CHANGELOG / API docs from code",
    },
    {
      key: "security-review",
      description: "App-surface hardening pass (OWASP-oriented)",
    },
  ]
}

export function openSkillDialog(
  dialog: ReturnType<typeof useDialog>,
  props: SkillDialogProps,
) {
  const hasScopedSkills = props.skills.some((skill) => skillSourceCategory(skill.key) !== undefined)
  openDialogSelect(dialog, {
    title: "Skills",
    placeholder: "Filter skills…",
    size: "large",
    options: props.skills.map((skill) => {
      const source = skillSourceCategory(skill.key)
      const cleaned = skill.description.replace(/\s+/g, " ").trim()
      return {
        title: skill.key,
        value: skill.key,
        category: source ?? (hasScopedSkills ? "General" : undefined),
        description: cleaned,
        compactDescription: cleaned,
        searchText: `${skill.key} ${source ?? ""} ${skill.description}`,
      }
    }),
    onSelect: (option) => {
      const skill = props.skills.find((item) => item.key === option.value)
      if (skill) props.onSelect(skill)
    },
    footer: "Enter inserts the skill into the composer",
  })
}
