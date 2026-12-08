import { describe, expect, it } from "vitest";
import { attachmentFile, attachmentName } from "./attachment-name.js";

describe("attachmentName", () => {
  it("drops the folder and the id OpenOrc stored the file under", () => {
    expect(attachmentName("/data/attachments/0b7c6a1e-3f2d-4c5b-9a8e-1d2c3b4a5f6e-Design notes.pdf")).toBe("Design notes.pdf");
    expect(attachmentName("C:\\data\\attachments\\0b7c6a1e-3f2d-4c5b-9a8e-1d2c3b4a5f6e-shot.png")).toBe("shot.png");
  });

  it("keeps a name stored without an id", () => {
    expect(attachmentName("/Users/me/report.md")).toBe("report.md");
  });
});

describe("attachmentFile", () => {
  it("drops the folder on either kind of path", () => {
    expect(attachmentFile("C:\\data\\attachments\\0f8fad5b-d9cb-469f-a165-70867728950e.png")).toBe("0f8fad5b-d9cb-469f-a165-70867728950e.png");
    expect(attachmentFile("/data/attachments/0f8fad5b-d9cb-469f-a165-70867728950e.png")).toBe("0f8fad5b-d9cb-469f-a165-70867728950e.png");
  });
});
