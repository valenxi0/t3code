// Project tasks live as one markdown brief per task in `<project root>/.t3/tasks/<slug>.md`.
// A small front matter block holds the fields the card shows; the body is the brief itself.
// Agents and people edit these files directly, so parsing is forgiving and writing keeps
// every key and line it does not own.

export const TASKS_DIR = ".t3/tasks";

export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number] | "archived";

export interface ProjectTask {
  /** Workspace-relative path, such as `.t3/tasks/act1-quest-givers.md`. */
  readonly path: string;
  readonly slug: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly phase: string | null;
  readonly threadId: string | null;
  readonly pr: number | null;
  readonly updatedAt: string | null;
  readonly updatedBy: string | null;
  /** First paragraph of the body: the one-line context shown on the card. */
  readonly summary: string;
  /** Everything after the front matter. */
  readonly body: string;
  readonly fields: ReadonlyArray<readonly [string, string]>;
}

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
}

function quoteIfNeeded(value: string): string {
  return /^[\w ./()+,-]*$/.test(value) && value.trim() === value && value !== ""
    ? value
    : JSON.stringify(value);
}

function normalizeStatus(value: string | undefined): TaskStatus {
  const status = (value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s-]+/g, "_");
  if (status === "active" || status === "doing" || status === "started") return "in_progress";
  if (status === "complete" || status === "completed") return "done";
  if (status === "archived" || status === "deleted") return "archived";
  return (TASK_STATUSES as ReadonlyArray<string>).includes(status)
    ? (status as TaskStatus)
    : "todo";
}

function firstParagraph(body: string): string {
  for (const block of body.split(/\r?\n\s*\r?\n/)) {
    const text = block.trim();
    if (text === "" || text.startsWith("#")) continue;
    return text.replaceAll(/\s*\r?\n\s*/g, " ");
  }
  return "";
}

export function slugOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

export function parseTaskFile(path: string, contents: string): ProjectTask {
  const match = FRONT_MATTER.exec(contents);
  const fields: Array<readonly [string, string]> = [];
  if (match) {
    for (const line of match[1]!.split(/\r?\n/)) {
      const colon = line.indexOf(":");
      if (colon <= 0 || line.startsWith(" ") || line.startsWith("#")) continue;
      fields.push([line.slice(0, colon).trim(), unquote(line.slice(colon + 1))]);
    }
  }
  const get = (key: string) => fields.find(([name]) => name === key)?.[1];
  const body = match ? contents.slice(match[0].length) : contents;
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  const prValue = Number.parseInt((get("pr") ?? "").replace(/^#/, ""), 10);
  const slug = slugOf(path);
  return {
    path,
    slug,
    title: get("title") || heading || slug.replaceAll("-", " "),
    status: normalizeStatus(get("status")),
    phase: get("phase") || null,
    threadId: get("thread") || null,
    pr: Number.isFinite(prValue) ? prValue : null,
    updatedAt: get("updated") || null,
    updatedBy: get("updated_by") || null,
    summary: firstParagraph(body),
    body,
    fields,
  };
}

/** Rewrites the front matter with `changes`, keeping unknown keys, their order, and the body. */
export function serializeTask(
  task: ProjectTask,
  changes: Readonly<Record<string, string | number | null>>,
): string {
  const next = new Map<string, string>(task.fields);
  if (!next.has("title")) next.set("title", task.title);
  if (!next.has("status")) next.set("status", task.status);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === "") next.delete(key);
    else next.set(key, String(value));
  }
  const lines = [...next].map(([key, value]) => `${key}: ${quoteIfNeeded(value)}`);
  const body = task.body.replace(/^\r?\n+/, "");
  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}

export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return slug || "task";
}

export function newTaskFile(
  title: string,
  phase: string | null,
  takenSlugs: ReadonlySet<string>,
  nowIso: string,
): { readonly relativePath: string; readonly contents: string } {
  const base = slugify(title);
  let slug = base;
  for (let n = 2; takenSlugs.has(slug); n++) slug = `${base}-${n}`;
  const fields: Array<readonly [string, string]> = [
    ["title", title],
    ["status", "todo"],
  ];
  if (phase) fields.push(["phase", phase]);
  fields.push(["updated", nowIso], ["updated_by", "user"]);
  const header = fields.map(([key, value]) => `${key}: ${quoteIfNeeded(value)}`).join("\n");
  const body = [
    "What this task is and why it matters, in a sentence or two.",
    "",
    "## Done when",
    "- ",
    "",
    "## Where to look",
    "- ",
    "",
    "## Decisions",
    "- ",
    "",
  ].join("\n");
  return { relativePath: `${TASKS_DIR}/${slug}.md`, contents: `---\n${header}\n---\n\n${body}` };
}

const STATUS_TEXT: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "Active",
  blocked: "Blocked",
  done: "Done",
  archived: "Archived",
};

/** Self-contained text for the clipboard or a prompt: it still makes sense on another machine. */
export function taskContextText(
  task: ProjectTask,
  context: {
    readonly projectName: string;
    readonly briefPath: string;
    readonly prUrl: string | null;
  },
): string {
  const lines = [
    `# Task: ${task.title}`,
    `Project: ${context.projectName}. Status: ${STATUS_TEXT[task.status]}.${task.phase ? ` ${task.phase}.` : ""}`,
    `Brief: ${context.briefPath}`,
  ];
  if (task.pr !== null) lines.push(`PR: #${task.pr}${context.prUrl ? ` (${context.prUrl})` : ""}`);
  const body = task.body.replace(/^\s*#\s+.+\r?\n/, "").trim();
  if (body) lines.push("", body);
  return lines.join("\n");
}

export function startTaskPrompt(text: string, briefPath: string): string {
  return [
    `Work on this project task. Its brief is at ${briefPath}. Read it first.`,
    "",
    text,
    "",
    "While you work, keep the brief current: decisions, where things live, what is left.",
    "Set `status: in_progress` in its front matter now, and set `thread:` to your T3 thread id,",
    "the value of $T3CODE_THREAD_ID. When you finish, set `status: done`",
    "and add `pr: <number>` if you opened one. If you get stuck, set `status: blocked` and make",
    "the reason the first paragraph under the front matter.",
  ].join("\n");
}

export function checkTaskPrompt(text: string, briefPath: string): string {
  return [
    "Check whether this project task can start. Do not change code. The only file you may edit",
    `is the brief at ${briefPath}.`,
    "",
    text,
    "",
    "Read the brief and the code and docs it points to. Look for missing decisions, unfinished",
    "dependencies, and other briefs in .t3/tasks/ this one relies on.",
    'Answer "Ready" or "Blocked" with the reasons. If blocked, set `status: blocked` in the brief',
    "and make the reason its first paragraph.",
  ].join("\n");
}
