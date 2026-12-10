import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";

import { StatusDot, WorkingSpinner } from "./ProjectTasksSection";
import { orderSections, sortTasks } from "./sections";
import { PROJECT_TASKS_TEXT_CLASS } from "./styles";
import { startTaskPrompt, type ProjectTask } from "./taskFile";
import { useProjectTasks } from "./useProjectTasks";

const COLLAPSED_COUNT = 3;

function HeroTaskRow(props: {
  readonly task: ProjectTask;
  readonly environmentId: EnvironmentId;
  readonly showSection: boolean;
  readonly onStart: (task: ProjectTask) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { task } = props;
  const threadRef = task.threadId
    ? scopeThreadRef(props.environmentId, task.threadId as ThreadId)
    : null;
  const shell = useThreadShell(threadRef);
  const resumable = task.status === "in_progress" && threadRef !== null && shell !== null;
  const working =
    resumable && (shell.remoteWorking === true || threadRuntimeIsActive(shell.runtime));
  const hint = resumable ? gt`Open thread` : gt`Start here`;

  return (
    <li>
      <button
        type="button"
        className="group/hero-task flex h-8 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-3.5 text-left outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:hover:bg-white/[0.06]"
        onClick={() =>
          resumable
            ? void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(threadRef),
              })
            : props.onStart(task)
        }
      >
        <StatusDot status={task.status} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-foreground/80 group-hover/hero-task:text-foreground",
            PROJECT_TASKS_TEXT_CLASS,
          )}
        >
          {task.title}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {working ? <WorkingSpinner /> : null}
          <span className="group-hover/hero-task:hidden group-focus-visible/hero-task:hidden">
            {working
              ? gt`Working`
              : task.status === "blocked"
                ? gt`Blocked`
                : props.showSection
                  ? task.phase
                  : null}
          </span>
          <span className="hidden group-hover/hero-task:inline group-focus-visible/hero-task:inline">
            {hint}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * The project's open tasks under the new-thread composer. Picking one fills this draft with the
 * task brief; a task already running in a thread opens that thread instead.
 */
export function DraftHeroTasks(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly onComposerFocusRequest: () => void;
}) {
  const gt = useGT();
  const { root, data, briefPath, contextText } = useProjectTasks(
    props.environmentId,
    props.projectId,
  );
  const [expanded, setExpanded] = useState(false);
  if (root === null) return null;

  const open = data.tasks.filter(
    (task) => task.status === "in_progress" || task.status === "blocked" || task.status === "todo",
  );
  if (open.length === 0) return null;
  // Same order as the details card: section order, then the manual order inside each section.
  const sections = orderSections(
    data.sections,
    data.tasks.map((task) => task.phase),
  );
  const sectionRank = new Map(sections.map((section, index) => [section, index]));
  const ordered = sortTasks(open, data.order).toSorted(
    (a, b) =>
      (sectionRank.get(a.phase ?? "") ?? Infinity) - (sectionRank.get(b.phase ?? "") ?? Infinity),
  );
  const visible = expanded ? ordered : ordered.slice(0, COLLAPSED_COUNT);
  const hidden = ordered.length - COLLAPSED_COUNT;

  const start = (task: ProjectTask) => {
    const store = useComposerDraftStore.getState();
    const existing = store.getComposerDraft(props.composerDraftTarget)?.prompt ?? "";
    const text = startTaskPrompt(contextText(task), briefPath(task));
    store.setPrompt(props.composerDraftTarget, existing.trim() ? `${existing}\n\n${text}` : text);
    props.onComposerFocusRequest();
  };

  return (
    <section
      aria-label={gt`Up next`}
      className="pointer-events-auto absolute inset-x-0 top-full pt-3 [@media(max-height:34rem)]:hidden"
    >
      <div className="flex h-6 items-center justify-between px-3.5 text-xs text-muted-foreground">
        <span>
          {gt`Up next`}
          <span className="tabular-nums">{` · ${gt`${{ count: open.length }} open`}`}</span>
        </span>
        {hidden > 0 ? (
          <button
            type="button"
            className="cursor-pointer rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? gt`Show less` : gt`Show all`}
          </button>
        ) : null}
      </div>
      <ul className={cn(expanded && "max-h-56 overflow-y-auto")}>
        {visible.map((task) => (
          <HeroTaskRow
            key={task.path}
            task={task}
            environmentId={props.environmentId}
            showSection={sections.length > 1}
            onStart={start}
          />
        ))}
      </ul>
    </section>
  );
}
