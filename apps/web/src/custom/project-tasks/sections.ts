// Sections are the `phase` values on task briefs. `.t3/tasks/sections.json` keeps their order
// and lets a section exist before any task is in it. Sections that only appear on tasks follow
// the saved ones, in natural order.

import { TASKS_DIR } from "./taskFile";

export const SECTIONS_FILE = `${TASKS_DIR}/sections.json`;

export function parseSections(text: string): ReadonlyArray<string> {
  try {
    const value: unknown = JSON.parse(text);
    const list =
      value !== null && typeof value === "object" && "sections" in value ? value.sections : value;
    if (!Array.isArray(list)) return [];
    const names = list.flatMap((item) => (typeof item === "string" ? [item.trim()] : []));
    return [...new Set(names.filter(Boolean))];
  } catch {
    return [];
  }
}

export function serializeSections(sections: ReadonlyArray<string>): string {
  return `${JSON.stringify({ sections }, null, 2)}\n`;
}

export function orderSections(
  saved: ReadonlyArray<string>,
  phases: Iterable<string | null>,
): ReadonlyArray<string> {
  const known = new Set(saved);
  const extra = [...new Set(phases)]
    .filter((phase): phase is string => phase !== null && phase !== "" && !known.has(phase))
    .toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return [...saved, ...extra];
}
