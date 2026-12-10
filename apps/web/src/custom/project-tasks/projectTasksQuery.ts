import { request } from "@t3tools/client-runtime/rpc";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../../connection/runtime";
import { parseTaskFile, TASKS_DIR, type ProjectTask } from "./taskFile";

/**
 * Lists `.t3/tasks/` in the project root and reads every brief in one query, through the
 * server's stock project RPCs. A missing folder means no tasks yet. Polls while mounted so
 * edits agents make show up without a reload.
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
    if (Option.isNone(listing)) return [] as ReadonlyArray<ProjectTask>;
    const files = listing.value.entries
      .filter((entry) => entry.kind === "file" && entry.path.toLowerCase().endsWith(".md"))
      .map((entry) => entry.path);
    const reads = yield* Effect.forEach(
      files,
      (relativePath) =>
        request(WS_METHODS.projectsReadFile, {
          cwd: input.cwd,
          relativePath,
          allowMissing: true,
        }).pipe(Effect.option),
      { concurrency: 6 },
    );
    const tasks: Array<ProjectTask> = [];
    reads.forEach((read, index) => {
      if (Option.isNone(read) || read.value.exists === false) return;
      tasks.push(parseTaskFile(files[index]!, read.value.contents));
    });
    return tasks as ReadonlyArray<ProjectTask>;
  }),
});
