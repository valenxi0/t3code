// Sections are the `phase` values on task briefs. `.t3/tasks/sections.json` keeps the section
// order, sections that have no tasks yet, and the manual task order (brief slugs). Sections that
// only appear on tasks follow the saved ones in natural order; tasks missing from the saved order
// follow the ordered ones, by status and then title.

import { TASKS_DIR, type ProjectTask, type TaskStatus } from "./taskFile";

export const SECTIONS_FILE = `${TASKS_DIR}/sections.json`;

export interface TasksLayout {
  readonly sections: ReadonlyArray<string>;
  readonly order: ReadonlyArray<string>;
}

const STATUS_RANK: Record<TaskStatus, number> = {
  in_progress: 0,
  blocked: 1,
  todo: 2,
  done: 3,
  archived: 4,
};

function stringList(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) return [];
  const names = value.flatMap((item) => (typeof item === "string" ? [item.trim()] : []));
  return [...new Set(names.filter(Boolean))];
}

export function parseLayout(text: string): TasksLayout {
  try {
    const value: unknown = JSON.parse(text);
    if (Array.isArray(value)) return { sections: stringList(value), order: [] };
    if (value === null || typeof value !== "object") return { sections: [], order: [] };
    return {
      sections: "sections" in value ? stringList(value.sections) : [],
      order: "order" in value ? stringList(value.order) : [],
    };
  } catch {
    return { sections: [], order: [] };
  }
}

export function serializeLayout(layout: TasksLayout): string {
  return `${JSON.stringify({ sections: layout.sections, order: layout.order }, null, 2)}\n`;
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

export function sortTasks(
  tasks: ReadonlyArray<ProjectTask>,
  order: ReadonlyArray<string>,
): ReadonlyArray<ProjectTask> {
  const rank = new Map(order.map((slug, index) => [slug, index]));
  return tasks.toSorted(
    (a, b) =>
      (rank.get(a.slug) ?? Infinity) - (rank.get(b.slug) ?? Infinity) ||
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.title.localeCompare(b.title),
  );
}

/** Moves `item` next to `target` (before it, or after it when `after`), or to the end. */
export function moveItem<T>(
  list: ReadonlyArray<T>,
  item: T,
  target: T | null,
  after: boolean,
): ReadonlyArray<T> {
  const rest = list.filter((entry) => entry !== item);
  const index = target === null ? -1 : rest.indexOf(target);
  if (index === -1) return [...rest, item];
  const at = after ? index + 1 : index;
  return [...rest.slice(0, at), item, ...rest.slice(at)];
}
