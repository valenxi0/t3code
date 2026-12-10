import { describe, expect, it } from "vite-plus/test";

import { newTaskFile, parseTaskFile, serializeTask, slugify, taskContextText } from "./taskFile";

const BRIEF = `---
title: "Act I quests: wire quest givers"
status: active
phase: Phase 4
pr: "#51"
owner: claude
---

Prologue chain works. Act I needs 3 quest givers
and the turn-in UI.

## Done when
- 3 givers placed
`;

describe("taskFile", () => {
  it("parses front matter, aliases and the summary", () => {
    const task = parseTaskFile(".t3/tasks/act1-quest-givers.md", BRIEF);
    expect(task.title).toBe("Act I quests: wire quest givers");
    expect(task.status).toBe("in_progress");
    expect(task.phase).toBe("Phase 4");
    expect(task.pr).toBe(51);
    expect(task.slug).toBe("act1-quest-givers");
    expect(task.summary).toBe(
      "Prologue chain works. Act I needs 3 quest givers and the turn-in UI.",
    );
  });

  it("falls back to the heading or file name without front matter", () => {
    expect(parseTaskFile(".t3/tasks/x.md", "# Fix the HUD\n\nBody").title).toBe("Fix the HUD");
    const bare = parseTaskFile(".t3/tasks/fix-hud.md", "Just text");
    expect(bare.title).toBe("fix hud");
    expect(bare.status).toBe("todo");
  });

  it("rewrites only the keys it changes and keeps the body and unknown keys", () => {
    const task = parseTaskFile(".t3/tasks/a.md", BRIEF);
    const next = serializeTask(task, { status: "done", pr: null, thread: "t-1" });
    expect(next).toContain("owner: claude");
    expect(next).toContain("status: done");
    expect(next).not.toContain("pr:");
    expect(next).toContain("thread: t-1");
    expect(next).toContain('title: "Act I quests: wire quest givers"');
    expect(next.endsWith("- 3 givers placed\n")).toBe(true);
    const again = parseTaskFile(".t3/tasks/a.md", next);
    expect(again.status).toBe("done");
    expect(again.title).toBe(task.title);
    expect(again.summary).toBe(task.summary);
  });

  it("creates unique slugs and a parseable new brief", () => {
    expect(slugify("Save quest progress in DataStore!")).toBe("save-quest-progress-in-datastore");
    const file = newTaskFile(
      "Pin quest: HUD",
      "Phase 4",
      new Set(["pin-quest-hud"]),
      "2026-12-09T00:00:00.000Z",
    );
    expect(file.relativePath).toBe(".t3/tasks/pin-quest-hud-2.md");
    const task = parseTaskFile(file.relativePath, file.contents);
    expect(task.title).toBe("Pin quest: HUD");
    expect(task.phase).toBe("Phase 4");
    expect(task.status).toBe("todo");
  });

  it("builds self-contained context text", () => {
    const task = parseTaskFile(".t3/tasks/a.md", BRIEF);
    const text = taskContextText(task, {
      projectName: "cloutworld",
      briefPath: "E:/Coding Projects/cloutworld/.t3/tasks/a.md",
      prUrl: "https://github.com/o/r/pull/51",
    });
    expect(text.split("\n").slice(0, 4)).toEqual([
      "# Task: Act I quests: wire quest givers",
      "Project: cloutworld. Status: Active. Phase 4.",
      "Brief: E:/Coding Projects/cloutworld/.t3/tasks/a.md",
      "PR: #51 (https://github.com/o/r/pull/51)",
    ]);
    expect(text).toContain("## Done when");
  });
});
