import { expect, it } from "vitest";

import { scriptSkills } from "./doctor.js";

it("says what script skills need of Node, where the rest of KOS runs without it", () => {
  expect(scriptSkills()).toEqual({ ok: true, detail: "node >= 22.15" });
  expect(scriptSkills("script skills need Node 22.15 or later, and this is v22.5.0")).toEqual({ ok: false, detail: "script skills need Node 22.15 or later, and this is v22.5.0" });
});
