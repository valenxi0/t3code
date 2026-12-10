import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  CopyIcon,
  FileTextIcon,
  GitBranchIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";

import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS,
  THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useProject, useServerConfigs, useThreadShell } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import { projectTasksQuery } from "./projectTasksQuery";
import { PROJECT_TASKS_TEXT_CLASS } from "./styles";
import {
  checkTaskPrompt,
  newTaskFile,
  serializeTask,
  startTaskPrompt,
  TASK_STATUSES,
  taskContextText,
  type ProjectTask,
  type TaskStatus,
} from "./taskFile";

export const PROJECT_TASKS_LIST_ATTRIBUTE = "data-thread-project-tasks-list";

const STATUS_RANK: Record<TaskStatus, number> = {
  in_progress: 0,
  blocked: 1,
  todo: 2,
  done: 3,
  archived: 4,
};

function StatusDot({ status }: { readonly status: TaskStatus }) {
  const done = status === "done" || status === "archived";
  return (
    <svg
      aria-hidden
      viewBox="0 0 14 14"
      className={cn(
        "size-3.5 shrink-0",
        status === "todo" && "text-muted-foreground",
        status === "in_progress" && "text-info",
        status === "blocked" && "text-warning",
        done && "text-success",
      )}
    >
      {done ? (
        <>
          <circle cx="7" cy="7" r="7" fill="currentColor" />
          <path
            d="M4 7.2 6.1 9.2 10 5"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-success-foreground"
          />
        </>
      ) : (
        <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
      {status === "in_progress" ? <path d="M7 2.5a4.5 4.5 0 0 1 0 9z" fill="currentColor" /> : null}
      {status === "blocked" ? (
        <path d="M4.5 7h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      ) : null}
    </svg>
  );
}

function WorkingSpinner() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 10 10"
      className="size-2.5 shrink-0 animate-spin text-info motion-reduce:animate-none"
    >
      <circle
        cx="5"
        cy="5"
        r="4"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="1.5"
      />
      <path
        d="M5 1a4 4 0 0 1 4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

interface TaskActions {
  readonly cycle: (task: ProjectTask) => void;
  readonly start: (task: ProjectTask, mode: "local" | "worktree") => void;
  readonly sendHere: (task: ProjectTask) => void;
  readonly check: (task: ProjectTask) => void;
  readonly copy: (task: ProjectTask) => void;
  readonly openBrief: (task: ProjectTask) => void;
  readonly openThread: (task: ProjectTask) => void;
  readonly archive: (task: ProjectTask) => void;
  readonly prUrl: (task: ProjectTask) => string | null;
}

function TaskRow(props: {
  readonly task: ProjectTask;
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly actions: TaskActions;
}) {
  const gt = useGT();
  const { task, actions } = props;
  const shell = useThreadShell(
    task.threadId ? scopeThreadRef(props.environmentId, task.threadId as ThreadId) : null,
  );
  const working =
    task.status === "in_progress" &&
    shell !== null &&
    (shell.remoteWorking === true || threadRuntimeIsActive(shell.runtime));
  const statusLabel = {
    todo: gt`To do`,
    in_progress: gt`Active`,
    blocked: gt`Blocked`,
    done: gt`Done`,
    archived: gt`Archived`,
  }[task.status];
  const updated = task.updatedAt ? formatRelativeTimeLabel(task.updatedAt) : "";
  const prUrl = actions.prUrl(task);
  const startable = task.status !== "done" && task.status !== "archived";
  const hasThread = task.threadId !== null && shell !== null;

  return (
    <li className={cn("rounded-lg", props.open && "bg-black/[0.035] dark:bg-white/[0.06]")}>
      <div className="flex min-w-0 items-start gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-black/[0.035] dark:hover:bg-white/[0.06]">
        <button
          type="button"
          className="relative mt-[3px] shrink-0 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={gt`${{ status: statusLabel }}. Change status`}
          onClick={() => actions.cycle(task)}
        >
          <StatusDot status={task.status} />
        </button>
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-sm"
          aria-expanded={props.open}
          onClick={props.onToggle}
        >
          <span
            className={cn(
              cn("block leading-4.5 text-foreground/85", PROJECT_TASKS_TEXT_CLASS),
              !props.open && "truncate",
              task.status === "done" &&
                "text-muted-foreground line-through decoration-muted-foreground/50",
            )}
          >
            {task.title}
          </span>
          {working ? (
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <WorkingSpinner />
              <span className="truncate">{gt`Working in ${{ title: shell.title }}`}</span>
            </span>
          ) : task.status === "blocked" && task.summary && !props.open ? (
            <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {task.summary}
            </span>
          ) : null}
        </button>
      </div>

      {props.open ? (
        <div className="flex flex-col gap-2 px-2.5 pt-0.5 pb-2.5 pl-8">
          {task.summary ? (
            <p className="text-xs leading-relaxed text-foreground/80">{task.summary}</p>
          ) : null}
          <button
            type="button"
            className="flex w-fit cursor-pointer items-center gap-1.5 text-xs text-foreground/80 underline decoration-border underline-offset-2 hover:text-foreground"
            onClick={() => actions.openBrief(task)}
          >
            <FileTextIcon className="size-3.5 text-muted-foreground" aria-hidden />
            {`${task.slug}.md`}
          </button>
          <div className="text-xs leading-relaxed text-muted-foreground">
            <div>
              {statusLabel}
              {task.phase ? ` · ${task.phase}` : ""}
              {task.updatedBy ? ` · ${task.updatedBy}` : ""}
              {updated ? `, ${updated}` : ""}
            </div>
            {hasThread ? (
              <button
                type="button"
                className="block max-w-full cursor-pointer truncate text-left text-foreground/80 underline decoration-border underline-offset-2 hover:text-foreground"
                onClick={() => actions.openThread(task)}
              >
                {shell.title}
              </button>
            ) : null}
            {task.pr !== null ? (
              prUrl ? (
                <a
                  href={prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-foreground/80 underline decoration-border underline-offset-2 hover:text-foreground"
                >
                  {gt`PR #${{ number: task.pr }}`}
                </a>
              ) : (
                <span>{gt`PR #${{ number: task.pr }}`}</span>
              )
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <Menu>
              {startable || hasThread ? (
                <div role="group" className={cn(THREAD_DETAILS_PANEL_SPLIT_GROUP_CLASS, "w-auto")}>
                  <ThreadDetailsControl
                    size="xs"
                    variant="ghost"
                    part="primary"
                    tone="primary"
                    onClick={() =>
                      hasThread && task.status === "in_progress"
                        ? actions.openThread(task)
                        : actions.start(task, "local")
                    }
                  >
                    {hasThread && task.status === "in_progress" ? (
                      <SquareArrowOutUpRightIcon
                        className={THREAD_DETAILS_PANEL_ICON_CLASS}
                        aria-hidden
                      />
                    ) : (
                      <PlayIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                    )}
                    <span className={cn("truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                      {hasThread && task.status === "in_progress"
                        ? gt`Open thread`
                        : gt`Start task`}
                    </span>
                  </ThreadDetailsControl>
                  <span aria-hidden="true" className={THREAD_DETAILS_PANEL_SPLIT_SEPARATOR_CLASS} />
                  <MenuTrigger
                    render={
                      <ThreadDetailsControl
                        size="xs"
                        variant="ghost"
                        part="secondary"
                        aria-label={gt`More task actions`}
                      />
                    }
                  >
                    <ChevronDownIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
                  </MenuTrigger>
                </div>
              ) : (
                <MenuTrigger
                  render={<ThreadDetailsControl size="xs" variant="ghost" part="meta" />}
                >
                  {gt`Actions`}
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                </MenuTrigger>
              )}
              <MenuPopup align="start" className="min-w-56">
                {startable ? (
                  <>
                    <MenuItem onClick={() => actions.start(task, "local")}>
                      <PlayIcon aria-hidden />
                      <MenuItemLabel>{gt`Start in new thread`}</MenuItemLabel>
                    </MenuItem>
                    <MenuItem onClick={() => actions.start(task, "worktree")}>
                      <GitBranchIcon aria-hidden />
                      <MenuItemLabel>{gt`Start in a worktree`}</MenuItemLabel>
                    </MenuItem>
                    <MenuItem onClick={() => actions.sendHere(task)}>
                      <SendIcon aria-hidden />
                      <MenuItemLabel>{gt`Send to this thread`}</MenuItemLabel>
                    </MenuItem>
                    <MenuItem onClick={() => actions.check(task)}>
                      <CircleHelpIcon aria-hidden />
                      <MenuItemLabel>{gt`Check if it can start`}</MenuItemLabel>
                    </MenuItem>
                    <MenuSeparator />
                  </>
                ) : null}
                <MenuItem onClick={() => actions.copy(task)}>
                  <CopyIcon aria-hidden />
                  <MenuItemLabel>{gt`Copy task with context`}</MenuItemLabel>
                </MenuItem>
                <MenuItem onClick={() => actions.openBrief(task)}>
                  <FileTextIcon aria-hidden />
                  <MenuItemLabel>{gt`Open brief`}</MenuItemLabel>
                </MenuItem>
                <MenuSeparator />
                <MenuItem variant="destructive" onClick={() => actions.archive(task)}>
                  <ArchiveIcon aria-hidden />
                  <MenuItemLabel>{gt`Archive task`}</MenuItemLabel>
                </MenuItem>
              </MenuPopup>
            </Menu>
            <ThreadDetailsControl
              size="icon-xs"
              variant="ghost"
              part="icon"
              aria-label={gt`Copy task with context`}
              onClick={() => actions.copy(task)}
            >
              <CopyIcon className="size-3.5" aria-hidden />
            </ThreadDetailsControl>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function ProjectTasksSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly onComposerFocusRequest: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const serverConfig = useServerConfigs().get(props.environmentId);
  const root =
    project !== null &&
    serverConfig !== undefined &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot)
      ? project.workspaceRoot
      : null;
  const query = useEnvironmentQuery(
    root ? projectTasksQuery({ environmentId: props.environmentId, input: { cwd: root } }) : null,
  );
  const writeProjectFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const handleNewThread = useNewThreadHandler();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const refresh = query.refresh;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reloads the task files when the window regains focus, since agents edit them outside this client
  useEffect(() => {
    if (root === null) return;
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [root, refresh]);

  if (root === null || project === null) return null;

  const tasks = (query.data ?? []).filter((task) => task.status !== "archived");
  const doneCount = tasks.filter((task) => task.status === "done").length;
  const shown = tasks
    .filter((task) => showDone || task.status !== "done")
    .toSorted(
      (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.title.localeCompare(b.title),
    );
  const phases = [...new Set(shown.map((task) => task.phase ?? ""))].toSorted((a, b) =>
    a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true }),
  );
  const briefPath = (task: ProjectTask) => resolveWorkspaceFilePath(task.path, root);
  const prUrl = (task: ProjectTask) => {
    const identity = project.repositoryIdentity;
    return task.pr !== null && identity?.provider === "github" && identity.owner && identity.name
      ? `https://github.com/${identity.owner}/${identity.name}/pull/${task.pr}`
      : null;
  };
  const contextText = (task: ProjectTask) =>
    taskContextText(task, {
      projectName: project.title,
      briefPath: briefPath(task),
      prUrl: prUrl(task),
    });

  const save = async (relativePath: string, contents: string) => {
    const result = await writeProjectFile({
      environmentId: props.environmentId,
      input: { cwd: root, relativePath, contents },
    });
    if (result._tag === "Success") {
      refresh();
      return true;
    }
    if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not save the task`,
        description: error instanceof Error ? error.message : undefined,
      });
    }
    return false;
  };
  const update = (task: ProjectTask, changes: Record<string, string | number | null>) =>
    save(
      task.path,
      serializeTask(task, { ...changes, updated: new Date().toISOString(), updated_by: "user" }),
    );

  const actions: TaskActions = {
    prUrl,
    cycle: (task) => {
      const index = TASK_STATUSES.indexOf(task.status as (typeof TASK_STATUSES)[number]);
      void update(task, { status: TASK_STATUSES[(index + 1) % TASK_STATUSES.length]! });
    },
    start: (task, mode) => {
      void (async () => {
        const opened = await handleNewThread(
          scopeProjectRef(props.environmentId, props.projectId),
          {
            envMode: mode,
            prompt: startTaskPrompt(contextText(task), briefPath(task)),
          },
        ).catch(() => null);
        if (opened === null) return;
        await update(task, { status: "in_progress", thread: opened.threadId });
      })();
    },
    sendHere: (task) => {
      const store = useComposerDraftStore.getState();
      const existing = store.getComposerDraft(props.composerDraftTarget)?.prompt ?? "";
      const text = startTaskPrompt(contextText(task), briefPath(task));
      store.setPrompt(props.composerDraftTarget, existing.trim() ? `${existing}\n\n${text}` : text);
      props.onComposerFocusRequest();
    },
    check: (task) => {
      void handleNewThread(scopeProjectRef(props.environmentId, props.projectId), {
        envMode: "local",
        prompt: checkTaskPrompt(contextText(task), briefPath(task)),
      }).catch(() => null);
    },
    copy: (task) => {
      void writeTextToClipboard(contextText(task)).then(
        () => toastManager.add({ type: "success", title: gt`Copied with context`, timeout: 1800 }),
        () => toastManager.add({ type: "error", title: gt`Could not copy the task` }),
      );
    },
    openBrief: (task) => {
      useRightPanelStore
        .getState()
        .openFile(
          { environmentId: props.environmentId, threadId: props.threadId },
          briefPath(task),
        );
    },
    openThread: (task) => {
      if (task.threadId === null) return;
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(
          scopeThreadRef(props.environmentId, task.threadId as ThreadId),
        ),
      });
    },
    archive: (task) => {
      setOpenPath(null);
      void update(task, { status: "archived" });
    },
  };

  const addTask = async () => {
    const title = draftTitle.trim();
    if (!title) return;
    const phase = shown.find((task) => task.status !== "done")?.phase ?? null;
    const file = newTaskFile(
      title,
      phase,
      new Set((query.data ?? []).map((task) => task.slug)),
      new Date().toISOString(),
    );
    if (await save(file.relativePath, file.contents)) {
      setDraftTitle("");
      setOpenPath(file.relativePath);
    }
  };
  const onAddKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void addTask();
    }
    if (event.key === "Escape") setDraftTitle("");
  };

  return (
    <ThreadDetailsSection
      headingId="thread-details-project-tasks-heading"
      title={gt`Project tasks`}
      actions={
        <>
          {doneCount > 0 ? (
            <ThreadDetailsControl
              size="xs"
              variant="ghost"
              part="meta"
              aria-pressed={showDone}
              onClick={() => setShowDone((value) => !value)}
            >
              <span className="tabular-nums">
                {showDone ? gt`Hide done` : gt`${{ count: doneCount }} done`}
              </span>
            </ThreadDetailsControl>
          ) : null}
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt`Reload tasks`}
            onClick={refresh}
          >
            <RefreshCwIcon
              className={cn("size-3.5", query.isPending && "animate-spin")}
              aria-hidden
            />
          </ThreadDetailsControl>
        </>
      }
    >
      <div>
        {shown.length > 0 ? (
          <div {...{ [PROJECT_TASKS_LIST_ATTRIBUTE]: "" }} className="max-h-96 overflow-y-auto">
            {phases.map((phase) => {
              const items = shown.filter((task) => (task.phase ?? "") === phase);
              const open = items.filter((task) => task.status !== "done").length;
              return (
                <div key={phase || "none"} className="pb-1">
                  {phase ? (
                    <div className="px-2.5 pt-1 pb-0.5 text-xs text-muted-foreground">
                      {phase}
                      <span className="tabular-nums">{` · ${gt`${{ count: open }} open`}`}</span>
                    </div>
                  ) : null}
                  <ul>
                    {items.map((task) => (
                      <TaskRow
                        key={task.path}
                        task={task}
                        environmentId={props.environmentId}
                        open={openPath === task.path}
                        onToggle={() =>
                          setOpenPath((current) => (current === task.path ? null : task.path))
                        }
                        actions={actions}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        ) : query.isPending && query.data === null ? null : (
          <p className="px-2.5 pb-1 text-xs leading-relaxed text-muted-foreground">
            {tasks.length > 0
              ? gt`Everything is done. Add the next task below.`
              : gt`No tasks yet. Add one below, or ask an agent to break the next goal into tasks.`}
          </p>
        )}
        <label className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-muted-foreground focus-within:bg-black/[0.035] dark:focus-within:bg-white/[0.06]">
          <PlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
          <input
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            onKeyDown={onAddKeyDown}
            placeholder={gt`Add task`}
            aria-label={gt`Add task`}
            className={cn(
              "min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
              PROJECT_TASKS_TEXT_CLASS,
            )}
          />
        </label>
      </div>
    </ThreadDetailsSection>
  );
}
