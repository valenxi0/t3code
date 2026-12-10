import { describe, expect, it } from "vite-plus/test";

import { moveItem, orderSections, parseLayout, serializeLayout, sortTasks } from "./sections";
import { parseTaskFile } from "./taskFile";

const task = (slug: string, status: string) =>
  parseTaskFile(`.t3/tasks/${slug}.md`, `---\ntitle: ${slug}\nstatus: ${status}\n---\n`);

describe("sections", () => {
  it("round-trips the saved layout", () => {
    const layout = { sections: ["Phase 1", "Later"], order: ["b", "a"] };
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
  });

  it("accepts a bare array, trims, and drops junk and duplicates", () => {
    expect(parseLayout('[" A ", "", 3, "A", "B"]')).toEqual({ sections: ["A", "B"], order: [] });
    expect(parseLayout("not json")).toEqual({ sections: [], order: [] });
    expect(parseLayout('{"sections": "A"}')).toEqual({ sections: [], order: [] });
  });

  it("keeps saved order and appends task-only phases in natural order", () => {
    expect(orderSections(["Later", "Now"], ["Phase 10", null, "Now", "Phase 2", ""])).toEqual([
      "Later",
      "Now",
      "Phase 2",
      "Phase 10",
    ]);
  });

  it("sorts by saved order, then status, then title", () => {
    const tasks = [
      task("c", "todo"),
      task("b", "in_progress"),
      task("a", "todo"),
      task("d", "done"),
    ];
    expect(sortTasks(tasks, ["d", "a"]).map((item) => item.slug)).toEqual(["d", "a", "b", "c"]);
  });

  it("moves an item before or after a target, or to the end", () => {
    expect(moveItem(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], "a", null, true)).toEqual(["b", "c", "a"]);
  });
});
