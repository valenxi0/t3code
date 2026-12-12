import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon, EyeIcon, FlaskConicalIcon } from "lucide-react";
import { useState } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironmentProviders } from "~/state/environments";
import type { ProjectTask } from "./taskFile";

const roles = ["judgment", "code", "reviewer", "verify", "cleanup", "workers"] as const;
const preferencesSchema = Schema.Record(Schema.String, Schema.String);
const automatic: Readonly<Record<string, string>> = {};

export function useForgePreferences(environmentId: EnvironmentId, root: string | null) {
  return useLocalStorage(
    `t3code:custom:project-tasks:forge:${environmentId}:${root ?? ""}`,
    automatic,
    preferencesSchema,
  );
}

export function forgePrompt(request: string, preferences: Readonly<Record<string, string>>) {
  const choices = roles
    .filter((role) => preferences[role])
    .map((role) => [role, preferences[role]]);
  return [
    "$forge-mode",
    "Use project-tasks. Check live ownership and dependencies before claiming work. Respect existing holds and budget limits.",
    ...(choices.length
      ? [
          `Preferences for new assignments only (role, provider/model): ${JSON.stringify(choices)}. Check the live catalog before dispatch.`,
        ]
      : []),
    request,
  ].join("\n");
}

export function taskDetails(task: ProjectTask) {
  const fields = new Map(task.fields);
  const stage = task.status === "in_progress" ? fields.get("stage") : undefined;
  const modelKey =
    stage === "reviewing"
      ? "reviewer_model"
      : stage === "verifying"
        ? "verifier_model"
        : "builder_model";
  return {
    stage,
    model: stage ? fields.get(modelKey) : undefined,
    review: fields.get("review"),
    verification: fields.get("verification"),
    dependencies: fields.get("depends_on"),
  };
}

export function StageIcon({ stage }: { stage: string | undefined }) {
  if (stage === "reviewing") return <EyeIcon aria-hidden className="size-3.5 text-info" />;
  if (stage === "verifying") return <FlaskConicalIcon aria-hidden className="size-3.5 text-info" />;
  return null;
}

function Preferences({
  environmentId,
  values,
  change,
}: {
  environmentId: EnvironmentId;
  values: Readonly<Record<string, string>>;
  change: (value: Readonly<Record<string, string>>) => void;
}) {
  const gt = useGT();
  const labels = {
    judgment: gt`Planning and design`,
    code: gt`Building and fixes`,
    reviewer: gt`Code review`,
    verify: gt`Verification`,
    cleanup: gt`Cleanup`,
    workers: gt`Research`,
  };
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const options = providers
    .filter(
      (p) => p.enabled && p.installed && p.status !== "error" && p.availability !== "unavailable",
    )
    .flatMap((p) =>
      p.models.map((m) => ({
        value: `${p.instanceId}/${m.slug}`,
        label: `${m.name} · ${p.displayName ?? p.instanceId}`,
      })),
    );
  return (
    <>
      <p>{gt`Preferences for new Forge assignments on this device. Auto follows the skill. The composer controls the current model.`}</p>
      {roles.map((role) => {
        const value = values[role] ?? "";
        const items = [{ value: "", label: gt`Auto` }, ...options];
        if (value && !options.some((o) => o.value === value))
          items.push({ value, label: gt`Unavailable · ${{ value }}` });
        return (
          <div key={role} className="mt-1.5">
            {labels[role]}
            <Select
              items={items}
              value={value}
              onValueChange={(next) => change({ ...values, [role]: next ?? "" })}
            >
              <SelectTrigger size="compact" aria-label={labels[role]}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {items.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        );
      })}
    </>
  );
}

export function ForgeTools({
  tasks,
  environmentId,
  preferences,
  change,
  draft,
  children,
}: {
  tasks: ReadonlyArray<ProjectTask>;
  environmentId: EnvironmentId;
  preferences: Readonly<Record<string, string>>;
  change: (value: Readonly<Record<string, string>>) => void;
  draft: (request: string) => void;
  children: React.ReactNode;
}) {
  const gt = useGT();
  const [panel, setPanel] = useState<"models" | "activity" | null>(null);
  const [limit, setLimit] = useState(5);
  const recent =
    panel === "activity"
      ? tasks
          .filter((t) => t.updatedAt)
          .toSorted((a, b) => Date.parse(b.updatedAt ?? "") - Date.parse(a.updatedAt ?? ""))
      : [];
  return (
    <>
      <div className="flex items-center pr-1">
        <div className="min-w-0 flex-1">{children}</div>
        <Menu>
          <MenuTrigger render={<ThreadDetailsControl size="xs" variant="ghost" part="meta" />}>
            {gt`Forge`}
            <ChevronDownIcon aria-hidden className="size-3" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem
              onClick={() =>
                draft(
                  "Build a roadmap with phases, task briefs, dependencies and verification checks. Plan only. Goal: ",
                )
              }
            >
              <MenuItemLabel>{gt`Build plan`}</MenuItemLabel>
            </MenuItem>
            <MenuItem
              onClick={() => draft("Recommend the next ready task and explain why. Read only.")}
            >
              <MenuItemLabel>{gt`What’s next?`}</MenuItemLabel>
            </MenuItem>
            <MenuItem
              onClick={() =>
                draft(
                  "Orchestrate the selected phase using the existing task board. Stop at phase completion or when no eligible work remains. Ask for the phase if missing. Phase: ",
                )
              }
            >
              <MenuItemLabel>{gt`Orchestrate phase`}</MenuItemLabel>
            </MenuItem>
            <MenuItem
              onClick={() =>
                draft(
                  "Pause new assignments in this coordinator thread. Preserve in-flight work and record the resume point.",
                )
              }
            >
              <MenuItemLabel>{gt`Pause assignments here`}</MenuItemLabel>
            </MenuItem>
            <MenuItem
              onClick={() =>
                draft(
                  "Resume this thread’s previously authorized phase within its existing limits. Reconcile live work first.",
                )
              }
            >
              <MenuItemLabel>{gt`Resume phase here`}</MenuItemLabel>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => setPanel("activity")}>
              <MenuItemLabel>{gt`Activity`}</MenuItemLabel>
            </MenuItem>
            <MenuItem onClick={() => setPanel("models")}>
              <MenuItemLabel>{gt`Model preferences`}</MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      {panel ? (
        <div className="space-y-2 px-2.5 text-xs wrap-anywhere text-muted-foreground">
          <div className="flex items-center justify-between">
            <strong>{panel === "models" ? gt`Model preferences` : gt`Activity`}</strong>
            <ThreadDetailsControl
              size="xs"
              variant="ghost"
              part="meta"
              onClick={() => setPanel(null)}
            >{gt`Close`}</ThreadDetailsControl>
          </div>
          {panel === "models" ? (
            <Preferences environmentId={environmentId} values={preferences} change={change} />
          ) : (
            <>
              {!recent.length ? <p>{gt`No updates yet`}</p> : null}
              {recent.slice(0, limit).map((t) => {
                const activity = t.body
                  .split(/^##\s+Activity\s*$/im)[1]
                  ?.split(/^##\s/m)[0]
                  ?.trim();
                return (
                  <div key={t.path}>
                    <strong>{t.title}</strong>
                    <p>
                      {t.updatedBy} · {t.updatedAt}
                    </p>
                    <p>{activity?.split("\n").at(-1) || t.summary}</p>
                  </div>
                );
              })}
              {recent.length > limit ? (
                <ThreadDetailsControl
                  size="xs"
                  variant="ghost"
                  part="meta"
                  onClick={() => setLimit(limit + 5)}
                >{gt`Show more`}</ThreadDetailsControl>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
