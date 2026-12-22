import { describe, expect, it } from "vitest";

import { withoutUnseen } from "./invisible.js";

describe("withoutUnseen", () => {
  it("takes out controls, format characters and the line and paragraph separators, and nothing else", () => {
    expect(withoutUnseen("gpt‮-evil​\u0007  ﻿")).toBe("gpt-evil");
    expect(withoutUnseen("Recap · café 5%")).toBe("Recap · café 5%");
  });
});
