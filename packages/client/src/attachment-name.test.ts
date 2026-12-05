import { describe, expect, it } from "vitest";
import { attachmentName } from "./attachment-name.js";

describe("attachmentName", () => {
  it("drops the folder and the id OpenOrc stored the file under", () => {
    expect(attachmentName("/data/attachments/0b7c6a1e-3f2d-4c5b-9a8e-1d2c3b4a5f6e-Design notes.pdf")).toBe("Design notes.pdf");
    expect(attachmentName("C:\\data\\attachments\\0b7c6a1e-3f2d-4c5b-9a8e-1d2c3b4a5f6e-shot.png")).toBe("shot.png");
  });

  it("keeps a name stored without an id", () => {
    expect(attachmentName("/Users/me/report.md")).toBe("report.md");
  });
});
