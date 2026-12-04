import { describe, expect, it } from "vitest";

import {
  getAllowedFileExtensions,
  getFileAcceptAttribute,
} from "../../app/utils/file-format";

describe("file format policy", () => {
  it("only accepts PDF files for standard acts and annexes", () => {
    expect(
      getAllowedFileExtensions("deliberations-studio", "1", false)
    ).toEqual(["pdf"]);
    expect(getAllowedFileExtensions("deliberations-studio", "1", true)).toEqual(
      ["pdf"]
    );
  });

  it("only accepts XML for budgetary acts", () => {
    expect(
      getAllowedFileExtensions("documents-budgetaires-studio", "5", false)
    ).toEqual(["xml"]);
  });

  it("keeps budgetary annexes restricted to PDF", () => {
    expect(
      getAllowedFileExtensions("documents-budgetaires-studio", "5", true)
    ).toEqual(["pdf"]);
  });

  it("builds the native file input accept attribute", () => {
    expect(getFileAcceptAttribute(["pdf"])).toBe(".pdf");
    expect(getFileAcceptAttribute(["xml"])).toBe(".xml");
  });
});
