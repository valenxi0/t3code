import { request } from "@t3tools/client-runtime/rpc";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../../connection/runtime";
import { parseLayout, SECTIONS_FILE } from "./sections";
import { parseTaskFile, TASKS_DIR, type ProjectTask } from "./taskFile";

export interface ProjectTasksData {
  readonly tasks: ReadonlyArray<ProjectTask>;
  /** Section order from `sections.json`, including sections with no tasks yet. */
  readonly sections: ReadonlyArray<string>;
  /** Manual task order from `sections.json`, as brief slugs. */
  readonly order: ReadonlyArray<string>;
}

const EMPTY: ProjectTasksData = { tasks: [], sections: [], order: [] };

/**
 * Lists `.t3/tasks/` in the project root and reads every brief plus `sections.json` in one
 * query, through the server's stock project RPCs. A missing folder means no tasks yet. Polls
 * while mounted so edits agents make show up without a reload.
 */
export const projectTasksQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "custom:project-tasks",
  staleTimeMs: 0,
  idleTtlMs: 5 * 60_000,
  refreshIntervalMs: 15_000,
  execute: Effect.fn("ProjectTasks.load")(function* (input: { readonly cwd: string }) {
    const listing = yield* request(WS_METHODS.projectsListEntries, {
      cwd: input.cwd,
      directoryPath: TASKS_DIR,
    }).pipe(Effect.option);
    if (Option.isNone(listing)) return EMPTY;
    const files = listing.value.entries
      .filter((entry) => entry.kind === "file" && entry.path.toLowerCase().endsWith(".md"))
      .map((entry) => entry.path);
    const hasSections = listing.value.entries.some((entry) => entry.path === SECTIONS_FILE);
    const reads = yield* Effect.forEach(
      hasSections ? [...files, SECTIONS_FILE] : files,
      (relativePath) =>
        request(WS_METHODS.projectsReadFile, {
          cwd: input.cwd,
          relativePath,
          allowMissing: true,
        }).pipe(Effect.option),
      { concurrency: 6 },
    );
    const tasks: Array<ProjectTask> = [];
    let layout = { sections: [] as ReadonlyArray<string>, order: [] as ReadonlyArray<string> };
    reads.forEach((read, index) => {
      if (Option.isNone(read) || read.value.exists === false) return;
      if (index === files.length) layout = parseLayout(read.value.contents);
      else tasks.push(parseTaskFile(files[index]!, read.value.contents));
    });
    return { tasks, ...layout } satisfies ProjectTasksData;
  }),
});
