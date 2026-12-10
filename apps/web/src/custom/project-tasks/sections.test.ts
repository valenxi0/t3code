import { describe, expect, it } from "vite-plus/test";

import { orderSections, parseSections, serializeSections } from "./sections";

describe("sections", () => {
  it("round-trips the saved list", () => {
    expect(parseSections(serializeSections(["Phase 1", "Later"]))).toEqual(["Phase 1", "Later"]);
  });

  it("accepts a bare array, trims, and drops junk and duplicates", () => {
    expect(parseSections('[" A ", "", 3, "A", "B"]')).toEqual(["A", "B"]);
    expect(parseSections("not json")).toEqual([]);
    expect(parseSections('{"sections": "A"}')).toEqual([]);
  });

  it("keeps saved order and appends task-only phases in natural order", () => {
    expect(orderSections(["Later", "Now"], ["Phase 10", null, "Now", "Phase 2", ""])).toEqual([
      "Later",
      "Now",
      "Phase 2",
      "Phase 10",
    ]);
  });
});
