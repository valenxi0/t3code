import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { useEffect } from "react";

import { useProject, useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";

import { projectTasksQuery, type ProjectTasksData } from "./projectTasksQuery";
import { taskContextText, type ProjectTask } from "./taskFile";

const NO_DATA: ProjectTasksData = { tasks: [], sections: [], order: [] };

/**
 * Loads a project's task briefs and the helpers every task view needs. `root` is null for
 * scratch projects and while the project is unknown, and then nothing loads.
 */
export function useProjectTasks(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const serverConfig = useServerConfigs().get(environmentId);
  const root =
    project !== null &&
    serverConfig !== undefined &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot)
      ? project.workspaceRoot
      : null;
  const query = useEnvironmentQuery(
    root ? projectTasksQuery({ environmentId, input: { cwd: root } }) : null,
  );
  const refresh = query.refresh;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reloads the task files when the window regains focus, since agents edit them outside this client
  useEffect(() => {
    if (root === null) return;
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [root, refresh]);

  const briefPath = (task: ProjectTask) => (root ? resolveWorkspaceFilePath(task.path, root) : "");
  const prUrl = (task: ProjectTask) => {
    const identity = project?.repositoryIdentity;
    return task.pr !== null && identity?.provider === "github" && identity.owner && identity.name
      ? `https://github.com/${identity.owner}/${identity.name}/pull/${task.pr}`
      : null;
  };
  const contextText = (task: ProjectTask) =>
    taskContextText(task, {
      projectName: project?.title ?? "",
      briefPath: briefPath(task),
      prUrl: prUrl(task),
    });

  return {
    project,
    root,
    data: query.data ?? NO_DATA,
    loading: query.isPending && query.data === null,
    pending: query.isPending,
    refresh,
    briefPath,
    prUrl,
    contextText,
  };
}
