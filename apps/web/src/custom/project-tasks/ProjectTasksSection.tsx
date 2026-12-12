import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  CopyIcon,
  FileTextIcon,
  FolderInputIcon,
  FolderPlusIcon,
  GitBranchIcon,
  LinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SendIcon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import * as Schema from "effect/Schema";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import { ThreadDetailsSection } from "~/components/chat/ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "~/components/chat/threadDetailsPanelStyles";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import { toastManager } from "~/components/ui/toast";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useQuietThreadShells, useThreadShell } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import {
  moveItem,
  orderSections,
  SECTIONS_FILE,
  serializeLayout,
  sortTasks,
  type TasksLayout,
} from "./sections";
import { ForgeTools, forgePrompt, StageIcon, taskDetails, useForgePreferences } from "./ForgeTools";
import { PROJECT_TASKS_TEXT_CLASS } from "./styles";
import { useProjectTasks } from "./useProjectTasks";
import {
  checkTaskPrompt,
  newTaskFile,
  serializeTask,
  startTaskPrompt,
  TASK_STATUSES,
  type ProjectTask,
  type TaskStatus,
} from "./taskFile";

const PROJECT_TASKS_LIST_ATTRIBUTE = "data-thread-project-tasks-list";

const NO_COLLAPSED: ReadonlyArray<string> = [];
const COLLAPSED_SCHEMA = Schema.Array(Schema.String);

export function StatusDot({ status }: { readonly status: TaskStatus }) {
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

export function WorkingSpinner() {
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

type DragItem =
  | { readonly kind: "task"; readonly task: ProjectTask }
  | { readonly kind: "section"; readonly section: string };

/** Where a dragged item would land: next to the item `id`, above or below it. */
interface DropMark {
  readonly id: string;
  readonly after: boolean;
}

function dropAfter(event: DragMoveEvent | DragEndEvent): boolean {
  const rect = event.active.rect.current.translated;
  const over = event.over?.rect;
  return rect && over ? rect.top + rect.height / 2 > over.top + over.height / 2 : false;
}

function DropLine(props: { readonly after: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-2.5 h-0.5 rounded-full bg-primary",
        props.after ? "-bottom-px" : "-top-px",
      )}
    />
  );
}

interface TaskActions {
  readonly cycle: (task: ProjectTask) => void;
  readonly start: (task: ProjectTask, mode: "local" | "worktree") => void;
  readonly forge: (task: ProjectTask) => void;
  readonly sendHere: (task: ProjectTask) => void;
  readonly check: (task: ProjectTask) => void;
  readonly copy: (task: ProjectTask) => void;
  readonly openBrief: (task: ProjectTask) => void;
  readonly openThread: (task: ProjectTask) => void;
  readonly archive: (task: ProjectTask) => void;
  /** Links the task to the thread this card belongs to, marking a to-do task in progress. */
  readonly link: ((task: ProjectTask) => void) | null;
  readonly move: (task: ProjectTask, section: string) => void;
  readonly shift: (task: ProjectTask, step: -1 | 1) => void;
  readonly prUrl: (task: ProjectTask) => string | null;
  readonly currentThreadId: string;
}

function TaskRow(props: {
  readonly task: ProjectTask;
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly actions: TaskActions;
  readonly sections: ReadonlyArray<string>;
  readonly first: boolean;
  readonly last: boolean;
  readonly dropMark: DropMark | null;
}) {
  const gt = useGT();
  const { task, actions } = props;
  // The whole row drags; the 6px threshold keeps clicks on its buttons working.
  const data = { kind: "task", section: task.phase ?? "" };
  const drag = useDraggable({ id: task.path, data });
  const drop = useDroppable({ id: task.path, data });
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
  const details = taskDetails(task);
  const updated = task.updatedAt ? formatRelativeTimeLabel(task.updatedAt) : "";
  const prUrl = actions.prUrl(task);
  const startable = task.status !== "done" && task.status !== "archived";
  const hasThread = task.threadId !== null && shell !== null;
  const resumable = hasThread && task.status === "in_progress";

  return (
    <li
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      {...drag.listeners}
      className={cn(
        "relative rounded-lg",
        props.open && "bg-black/[0.035] dark:bg-white/[0.06]",
        drag.isDragging && "opacity-40",
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-black/[0.035] dark:hover:bg-white/[0.06]">
        <button
          type="button"
          className="relative mt-[3px] shrink-0 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label={gt`${{ status: details.stage ?? statusLabel }}. Change status`}
          onClick={() => actions.cycle(task)}
        >
          {details.stage === "reviewing" || details.stage === "verifying" ? (
            <StageIcon stage={details.stage} />
          ) : (
            <StatusDot status={task.status} />
          )}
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
            <div className="wrap-anywhere">
              {details.stage ? (
                <div>
                  {details.stage.replaceAll("_", " ")}
                  {details.model ? ` · ${details.model}` : ""}
                </div>
              ) : null}
              {details.dependencies ? (
                <div>{gt`Depends on ${{ tasks: details.dependencies }}`}</div>
              ) : null}
              {details.review ? <div>{gt`Review · ${{ result: details.review }}`}</div> : null}
              {details.verification ? (
                <div>{gt`Verification · ${{ result: details.verification }}`}</div>
              ) : null}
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
          {task.status === "todo" ? (
            <div>
              <ThreadDetailsControl
                size="xs"
                variant="ghost"
                part="meta"
                tone="primary"
                onClick={() => actions.forge(task)}
              >{gt`Start with Forge`}</ThreadDetailsControl>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {startable || hasThread ? (
              <ThreadDetailsControl
                size="xs"
                variant="ghost"
                part="meta"
                tone="primary"
                onClick={() =>
                  resumable ? actions.openThread(task) : actions.start(task, "local")
                }
              >
                {resumable ? (
                  <SquareArrowOutUpRightIcon className="size-3.5" aria-hidden />
                ) : (
                  <PlayIcon className="size-3.5" aria-hidden />
                )}
                {resumable ? gt`Open thread` : gt`Start task`}
              </ThreadDetailsControl>
            ) : null}
            <ThreadDetailsControl
              size="icon-xs"
              variant="ghost"
              part="icon"
              aria-label={gt`Copy task with context`}
              onClick={() => actions.copy(task)}
            >
              <CopyIcon className="size-3.5" aria-hidden />
            </ThreadDetailsControl>
            <Menu>
              <MenuTrigger
                render={
                  <ThreadDetailsControl
                    size="icon-xs"
                    variant="ghost"
                    part="icon"
                    aria-label={gt`More task actions`}
                  />
                }
              >
                <MoreHorizontalIcon className="size-3.5" aria-hidden />
              </MenuTrigger>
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
                {props.first ? null : (
                  <MenuItem onClick={() => actions.shift(task, -1)}>
                    <ArrowUpIcon aria-hidden />
                    <MenuItemLabel>{gt`Move up`}</MenuItemLabel>
                  </MenuItem>
                )}
                {props.last ? null : (
                  <MenuItem onClick={() => actions.shift(task, 1)}>
                    <ArrowDownIcon aria-hidden />
                    <MenuItemLabel>{gt`Move down`}</MenuItemLabel>
                  </MenuItem>
                )}
                {props.sections.length > 0 ? (
                  <MenuSub>
                    <MenuSubTrigger>
                      <FolderInputIcon aria-hidden />
                      {gt`Move to section`}
                    </MenuSubTrigger>
                    <MenuSubPopup className="max-w-56">
                      {[...props.sections, ""]
                        .filter((section) => section !== (task.phase ?? ""))
                        .map((section) => (
                          <MenuItem
                            key={section || "none"}
                            onClick={() => actions.move(task, section)}
                          >
                            <span className="min-w-0 truncate">{section || gt`No section`}</span>
                          </MenuItem>
                        ))}
                    </MenuSubPopup>
                  </MenuSub>
                ) : null}
                {props.first && props.last && props.sections.length === 0 ? null : (
                  <MenuSeparator />
                )}
                <MenuItem onClick={() => actions.copy(task)}>
                  <CopyIcon aria-hidden />
                  <MenuItemLabel>{gt`Copy task with context`}</MenuItemLabel>
                </MenuItem>
                {actions.link && task.threadId !== actions.currentThreadId && startable ? (
                  <MenuItem onClick={() => actions.link?.(task)}>
                    <LinkIcon aria-hidden />
                    <MenuItemLabel>{gt`Link to this thread`}</MenuItemLabel>
                  </MenuItem>
                ) : null}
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
          </div>
        </div>
      ) : null}
      {props.dropMark?.id === task.path ? <DropLine after={props.dropMark.after} /> : null}
    </li>
  );
}

/** One-line input for a task or section name. Enter saves, Escape or leaving it empty cancels. */
function NameInput(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly autoFocus?: boolean;
  readonly initialValue?: string;
  readonly cancelOnBlur?: boolean;
  readonly onSubmit: (text: string) => Promise<boolean>;
  readonly onCancel?: () => void;
}) {
  const [value, setValue] = useState(props.initialValue ?? "");
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const text = value.trim();
      if (text) void props.onSubmit(text).then((saved) => saved && setValue(""));
    }
    if (event.key === "Escape") {
      setValue("");
      props.onCancel?.();
    }
  };
  return (
    <label className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-muted-foreground focus-within:bg-black/[0.035] dark:focus-within:bg-white/[0.06]">
      {props.icon}
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => (props.cancelOnBlur || !value.trim()) && props.onCancel?.()}
        placeholder={props.label}
        aria-label={props.label}
        autoFocus={props.autoFocus}
        className={cn(
          "min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
          PROJECT_TASKS_TEXT_CLASS,
        )}
      />
    </label>
  );
}

function SectionGroup(props: {
  readonly section: string;
  readonly label: string;
  readonly openCount: number;
  readonly runningCount: number;
  readonly showHeader: boolean;
  readonly draggingTask: boolean;
  readonly collapsed: boolean;
  readonly renaming: boolean;
  readonly first: boolean;
  readonly last: boolean;
  readonly dropMark: DropMark | null;
  readonly onToggle: () => void;
  readonly onAdd: () => void;
  readonly onRename: (() => void) | null;
  readonly onRenameSubmit: (name: string) => Promise<boolean>;
  readonly onRenameCancel: () => void;
  readonly onShift: (step: -1 | 1) => void;
  /** "remove" for an empty section, "archive" when every task in it is done. */
  readonly removal: "remove" | "archive" | null;
  readonly onRemove: () => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const id = `section:${props.section}`;
  const data = { kind: "section", section: props.section };
  const { setNodeRef: dropRef, isOver } = useDroppable({ id, data });
  // Named sections drag by their header; "No section" always stays last.
  const {
    setNodeRef: dragRef,
    listeners,
    isDragging,
  } = useDraggable({ id, data, disabled: props.section === "" || props.renaming });
  const named = props.onRename !== null;
  return (
    <div
      ref={dropRef}
      className={cn(
        "relative rounded-lg pb-1",
        isOver && props.draggingTask && "bg-black/[0.035] dark:bg-white/[0.06]",
        isDragging && "opacity-40",
      )}
    >
      {props.showHeader ? (
        <div ref={dragRef} {...listeners} className="group/section flex min-w-0 items-center pr-1">
          {props.renaming ? (
            <div className="min-w-0 flex-1">
              <NameInput
                autoFocus
                cancelOnBlur
                initialValue={props.section}
                label={gt`Section name`}
                icon={<PencilIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />}
                onSubmit={props.onRenameSubmit}
                onCancel={props.onRenameCancel}
              />
            </div>
          ) : (
            <button
              type="button"
              aria-expanded={!props.collapsed}
              onClick={props.onToggle}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-sm px-2.5 pt-1 pb-0.5 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 transition-transform motion-reduce:transition-none",
                  !props.collapsed && "rotate-90",
                )}
                aria-hidden
              />
              <span className="truncate">{props.label}</span>
              <span className="shrink-0 tabular-nums">{` · ${gt`${{ count: props.openCount }} open`}`}</span>
              {props.runningCount > 0 ? (
                <span className="flex shrink-0 items-center gap-1 tabular-nums">
                  <span aria-hidden>·</span>
                  <WorkingSpinner />
                  <span className="text-info">{gt`${{ count: props.runningCount }} running`}</span>
                </span>
              ) : null}
            </button>
          )}
          {props.renaming ? null : (
            <span className="flex w-0 shrink-0 opacity-0 group-hover/section:w-auto group-hover/section:opacity-100 focus-within:w-auto focus-within:opacity-100 has-data-popup-open:w-auto has-data-popup-open:opacity-100 overflow-hidden">
              <ThreadDetailsControl
                size="icon-xs"
                variant="ghost"
                part="icon"
                aria-label={gt`Add task to ${{ section: props.label }}`}
                onClick={props.onAdd}
              >
                <PlusIcon className="size-3.5" aria-hidden />
              </ThreadDetailsControl>
              {named ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <ThreadDetailsControl
                        size="icon-xs"
                        variant="ghost"
                        part="icon"
                        aria-label={gt`Section actions for ${{ section: props.label }}`}
                      />
                    }
                  >
                    <MoreHorizontalIcon className="size-3.5" aria-hidden />
                  </MenuTrigger>
                  <MenuPopup align="end" className="min-w-44">
                    <MenuItem onClick={props.onRename ?? undefined}>
                      <PencilIcon aria-hidden />
                      <MenuItemLabel>{gt`Rename section`}</MenuItemLabel>
                    </MenuItem>
                    {props.first ? null : (
                      <MenuItem onClick={() => props.onShift(-1)}>
                        <ArrowUpIcon aria-hidden />
                        <MenuItemLabel>{gt`Move section up`}</MenuItemLabel>
                      </MenuItem>
                    )}
                    {props.last ? null : (
                      <MenuItem onClick={() => props.onShift(1)}>
                        <ArrowDownIcon aria-hidden />
                        <MenuItemLabel>{gt`Move section down`}</MenuItemLabel>
                      </MenuItem>
                    )}
                    {props.removal ? (
                      <>
                        <MenuSeparator />
                        <MenuItem variant="destructive" onClick={props.onRemove}>
                          {props.removal === "archive" ? (
                            <ArchiveIcon aria-hidden />
                          ) : (
                            <XIcon aria-hidden />
                          )}
                          <MenuItemLabel>
                            {props.removal === "archive" ? gt`Archive section` : gt`Remove section`}
                          </MenuItemLabel>
                        </MenuItem>
                      </>
                    ) : null}
                  </MenuPopup>
                </Menu>
              ) : null}
            </span>
          )}
        </div>
      ) : null}
      {props.collapsed ? null : props.children}
      {props.dropMark?.id === id ? <DropLine after={props.dropMark.after} /> : null}
    </div>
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
  const { project, root, data, loading, pending, refresh, briefPath, prUrl, contextText } =
    useProjectTasks(props.environmentId, props.projectId);
  const [preferences, changePreferences] = useForgePreferences(props.environmentId, root);
  const writeProjectFile = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const handleNewThread = useNewThreadHandler();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [addingIn, setAddingIn] = useState<string | null>(null);
  const [addingSection, setAddingSection] = useState(false);
  const [dragging, setDragging] = useState<DragItem | null>(null);
  const [dropMark, setDropMark] = useState<DropMark | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useLocalStorage(
    `t3code:custom:project-tasks:collapsed:${root ?? ""}`,
    NO_COLLAPSED,
    COLLAPSED_SCHEMA,
  );
  // Quiet shells change when a run starts or stops, not on every streamed token.
  const shells = useQuietThreadShells();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  if (root === null || project === null) return null;

  const tasks = data.tasks.filter((task) => task.status !== "archived");
  const sections = orderSections(
    data.sections,
    tasks.map((task) => task.phase),
  );
  const doneCount = tasks.filter((task) => task.status === "done").length;
  const ordered = sortTasks(tasks, data.order);
  const shown = ordered.filter((task) => showDone || task.status !== "done");
  const sectionOf = (task: ProjectTask) => task.phase ?? "";
  const workingThreads = new Set(
    shells
      .filter(
        (shell) =>
          shell.environmentId === props.environmentId &&
          (shell.remoteWorking === true || threadRuntimeIsActive(shell.runtime)),
      )
      .map((shell) => shell.id as string),
  );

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

  const draftForge = (request: string) => {
    const store = useComposerDraftStore.getState();
    if (store.getComposerDraft(props.composerDraftTarget)?.prompt.trim()) {
      toastManager.add({
        type: "error",
        title: gt`Finish or clear your draft before adding a Forge request`,
      });
      return;
    }
    store.setPrompt(props.composerDraftTarget, forgePrompt(request, preferences));
    props.onComposerFocusRequest();
  };
  const actions: TaskActions = {
    forge: (task) =>
      draftForge(
        `Work on this task in this thread. Read the current brief first: ${briefPath(task)}`,
      ),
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
    currentThreadId: props.threadId,
    link: (task) =>
      void update(task, {
        thread: props.threadId,
        ...(task.status === "todo" ? { status: "in_progress" } : {}),
      }),
    archive: (task) => {
      setOpenPath(null);
      void update(task, { status: "archived" });
    },
    move: (task, section) => {
      if (sectionOf(task) !== section) placeTask(task, section, null, true);
    },
    shift: (task, step) => {
      const items = shown.filter((item) => sectionOf(item) === sectionOf(task));
      const neighbor = items[items.indexOf(task) + step];
      if (neighbor) placeTask(task, sectionOf(task), neighbor, step > 0);
    },
  };

  const addTask = async (title: string, phase: string | null) => {
    const file = newTaskFile(
      title,
      phase,
      new Set(data.tasks.map((task) => task.slug)),
      new Date().toISOString(),
    );
    const saved = await save(file.relativePath, file.contents);
    if (saved) setOpenPath(file.relativePath);
    return saved;
  };
  const saveLayout = (layout: Partial<TasksLayout>) =>
    save(SECTIONS_FILE, serializeLayout({ sections, order: data.order, ...layout }));
  /** Puts `task` next to `target` in `section`, or at the end of `section` when no target. */
  function placeTask(
    task: ProjectTask,
    section: string,
    target: ProjectTask | null,
    after: boolean,
  ) {
    const anchor =
      target ??
      ordered.filter((item) => sectionOf(item) === section && item !== task).at(-1) ??
      null;
    const slugs = ordered.map((item) => item.slug);
    void saveLayout({
      order: moveItem(slugs, task.slug, anchor?.slug ?? null, target ? after : true),
    });
    if (sectionOf(task) !== section) void update(task, { phase: section || null });
  }
  const addSection = async (name: string) => {
    if (sections.includes(name)) {
      setAddingSection(false);
      return true;
    }
    const saved = await saveLayout({ sections: [...sections, name] });
    if (saved) setAddingSection(false);
    return saved;
  };
  const removeSection = (name: string) => {
    void saveLayout({ sections: sections.filter((section) => section !== name) });
  };
  /** Archives a finished section's tasks, then drops the section. The briefs stay on disk. */
  const archiveSection = async (name: string) => {
    await Promise.all(
      tasks
        .filter((task) => task.phase === name)
        .map((task) => update(task, { status: "archived" })),
    );
    removeSection(name);
  };
  const moveSection = (name: string, target: string, after: boolean) => {
    if (name !== target) void saveLayout({ sections: moveItem(sections, name, target, after) });
  };
  const renameSection = async (from: string, to: string) => {
    if (to !== from) {
      // Renaming onto an existing section merges the two.
      const saved = await saveLayout({
        sections: [...new Set(sections.map((section) => (section === from ? to : section)))],
      });
      if (!saved) return false;
      await Promise.all(
        data.tasks.filter((task) => task.phase === from).map((task) => update(task, { phase: to })),
      );
      if (collapsed.includes(from)) {
        setCollapsed((list) => [...list.filter((item) => item !== from && item !== to), to]);
      }
    }
    setRenaming(null);
    return true;
  };
  const toggleCollapsed = (section: string) =>
    setCollapsed((list) =>
      list.includes(section) ? list.filter((item) => item !== section) : [...list, section],
    );
  const startAddingIn = (section: string) => {
    if (collapsed.includes(section)) toggleCollapsed(section);
    setAddingIn(section);
  };

  const taskPaths = new Set(tasks.map((task) => task.path));
  // A dragged section only lands on named sections. A dragged task prefers the row under the
  // pointer and falls back to the section around it.
  const collision: CollisionDetection = (args) => {
    const kind: unknown = args.active.data.current?.kind;
    const hits = pointerWithin({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) =>
          kind !== "section" ||
          (container.data.current?.kind === "section" && container.data.current.section !== ""),
      ),
    });
    const row = hits.find((hit) => taskPaths.has(String(hit.id)));
    return row ? [row] : hits.slice(0, 1);
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    const section: unknown = active.data.current?.section;
    const task = tasks.find((item) => item.path === active.id);
    if (active.data.current?.kind === "section" && typeof section === "string") {
      setDragging({ kind: "section", section });
    } else if (task) {
      setDragging({ kind: "task", task });
    }
  };
  const onDragMove = (event: DragMoveEvent) => {
    const over = event.over;
    // Over a task row, or a section while dragging a section: show a line on the near edge.
    const next =
      over &&
      over.id !== event.active.id &&
      (taskPaths.has(String(over.id)) || dragging?.kind === "section")
        ? { id: String(over.id), after: dropAfter(event) }
        : null;
    if (next?.id !== dropMark?.id || next?.after !== dropMark?.after) setDropMark(next);
  };
  const endDrag = () => {
    setDragging(null);
    setDropMark(null);
  };
  const onDragEnd = (event: DragEndEvent) => {
    endDrag();
    const { active, over } = event;
    const target: unknown = over?.data.current?.section;
    if (!over || over.id === active.id || typeof target !== "string") return;
    const after = dropAfter(event);
    if (dragging?.kind === "section") {
      moveSection(dragging.section, target, after);
      return;
    }
    const task = tasks.find((item) => item.path === active.id);
    if (!task) return;
    const row = tasks.find((item) => item.path === over.id) ?? null;
    placeTask(task, target, row, after);
  };

  const hasSections = sections.length > 0;
  // Unsectioned tasks come last. With sections, that group gets a header and stays visible
  // while dragging so a task can be moved out of every section.
  // A finished section (every task done) hides with the done tasks.
  const finished = (section: string) => {
    const inSection = tasks.filter((task) => sectionOf(task) === section);
    return inSection.length > 0 && inSection.every((task) => task.status === "done");
  };
  const groups = [...sections, ""].filter((section) =>
    section !== ""
      ? showDone || !finished(section) || dragging?.kind === "task"
      : shown.some((task) => !task.phase) ||
        (hasSections && (dragging?.kind === "task" || addingIn === "")),
  );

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
            aria-label={gt`New section`}
            aria-pressed={addingSection}
            onClick={() => setAddingSection(true)}
          >
            <FolderPlusIcon className="size-3.5" aria-hidden />
          </ThreadDetailsControl>
          <ThreadDetailsControl
            size="icon-xs"
            variant="ghost"
            part="icon"
            aria-label={gt`Reload tasks`}
            onClick={refresh}
          >
            <RefreshCwIcon className={cn("size-3.5", pending && "animate-spin")} aria-hidden />
          </ThreadDetailsControl>
        </>
      }
    >
      <div>
        <ForgeTools
          tasks={tasks}
          preferences={preferences}
          change={changePreferences}
          environmentId={props.environmentId}
          draft={draftForge}
        >
          <NameInput
            label={gt`Add task`}
            icon={<PlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />}
            onSubmit={(title) =>
              addTask(title, shown.find((task) => task.status !== "done")?.phase ?? null)
            }
          />
        </ForgeTools>
        {shown.length > 0 || hasSections ? (
          <DndContext
            sensors={sensors}
            collisionDetection={collision}
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={endDrag}
          >
            <div {...{ [PROJECT_TASKS_LIST_ATTRIBUTE]: "" }}>
              {groups.map((section) => {
                const items = shown.filter((task) => sectionOf(task) === section);
                const inSection = tasks.filter((task) => sectionOf(task) === section);
                const index = sections.indexOf(section);
                return (
                  <SectionGroup
                    key={section || "none"}
                    section={section}
                    label={section || gt`No section`}
                    openCount={inSection.filter((task) => task.status !== "done").length}
                    runningCount={
                      inSection.filter(
                        (task) =>
                          task.status === "in_progress" &&
                          task.threadId !== null &&
                          workingThreads.has(task.threadId),
                      ).length
                    }
                    showHeader={hasSections}
                    draggingTask={dragging?.kind === "task"}
                    collapsed={hasSections && collapsed.includes(section)}
                    renaming={renaming !== null && renaming === section}
                    first={index <= 0}
                    last={index === sections.length - 1}
                    dropMark={dropMark}
                    onToggle={() => toggleCollapsed(section)}
                    onAdd={() => startAddingIn(section)}
                    onRename={section ? () => setRenaming(section) : null}
                    onRenameSubmit={(name) => renameSection(section, name)}
                    onRenameCancel={() => setRenaming(null)}
                    onShift={(step) => {
                      const neighbor = sections[index + step];
                      if (neighbor !== undefined) moveSection(section, neighbor, step > 0);
                    }}
                    removal={
                      section === ""
                        ? null
                        : inSection.length === 0
                          ? "remove"
                          : finished(section)
                            ? "archive"
                            : null
                    }
                    onRemove={() =>
                      inSection.length === 0 ? removeSection(section) : void archiveSection(section)
                    }
                  >
                    <ul>
                      {items.map((task, position) => (
                        <TaskRow
                          key={task.path}
                          task={task}
                          environmentId={props.environmentId}
                          open={openPath === task.path}
                          onToggle={() =>
                            setOpenPath((current) => (current === task.path ? null : task.path))
                          }
                          actions={actions}
                          sections={sections}
                          first={position === 0}
                          last={position === items.length - 1}
                          dropMark={dropMark}
                        />
                      ))}
                    </ul>
                    {addingIn === section ? (
                      <NameInput
                        autoFocus
                        label={gt`Add task`}
                        icon={<PlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />}
                        onSubmit={(title) => addTask(title, section || null)}
                        onCancel={() => setAddingIn(null)}
                      />
                    ) : null}
                  </SectionGroup>
                );
              })}
            </div>
            {createPortal(
              <DragOverlay dropAnimation={null}>
                {dragging?.kind === "task" ? (
                  <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border bg-popover px-2.5 py-1.5 shadow-md">
                    <StatusDot status={dragging.task.status} />
                    <span className={cn("truncate text-foreground", PROJECT_TASKS_TEXT_CLASS)}>
                      {dragging.task.title}
                    </span>
                  </div>
                ) : dragging?.kind === "section" ? (
                  <div className="flex min-w-0 items-center gap-1 rounded-lg border border-border bg-popover px-2.5 py-1 text-xs text-muted-foreground shadow-md">
                    <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
                    <span className="truncate">{dragging.section}</span>
                  </div>
                ) : null}
              </DragOverlay>,
              document.body,
            )}
          </DndContext>
        ) : loading ? null : (
          <p className="px-2.5 pb-1 text-xs leading-relaxed text-muted-foreground">
            {tasks.length > 0
              ? gt`Everything is done. Add the next task below.`
              : gt`No tasks yet. Add one below, or ask an agent to break the next goal into tasks.`}
          </p>
        )}
        {addingSection ? (
          <NameInput
            autoFocus
            label={gt`Section name`}
            icon={<FolderPlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />}
            onSubmit={addSection}
            onCancel={() => setAddingSection(false)}
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
