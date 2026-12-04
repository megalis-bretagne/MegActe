export const BUDGETARY_ACT_NATURE = "5";

export function getAllowedFileExtensions(
  fluxType: string | undefined,
  acteNature: unknown,
  isAnnex: boolean
): string[] {
  if (
    !isAnnex &&
    fluxType === "documents-budgetaires-studio" &&
    String(acteNature) === BUDGETARY_ACT_NATURE
  ) {
    return ["xml"];
  }

  return ["pdf"];
}

export function getFileAcceptAttribute(extensions: string[]): string {
  return extensions.map((extension) => `.${extension}`).join(",");
}
