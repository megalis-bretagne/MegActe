export const BUDGETARY_ACT_NATURE = "5";
const PDF_ANNEX_FORMAT_MESSAGE = "format PDF uniquement";
const PDF_ACT_FORMAT_MESSAGE =
  "format PDF uniquement - il n'est pas nécessaire d'inclure la version signée électroniquement de l'acte";
const XML_BUDGETARY_FORMAT_MESSAGE =
  "format XML uniquement - ATTENTION: NE METTRE QU'UN XML DocumentBudgetaire ou CFU scellé (PAS DE PESv2)";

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

export function getFileFormatMessage(
  fluxType: string | undefined,
  acteNature: unknown,
  isAnnex: boolean
): string {
  if (
    !isAnnex &&
    fluxType === "documents-budgetaires-studio" &&
    String(acteNature) === BUDGETARY_ACT_NATURE
  ) {
    return XML_BUDGETARY_FORMAT_MESSAGE;
  }

  return isAnnex ? PDF_ANNEX_FORMAT_MESSAGE : PDF_ACT_FORMAT_MESSAGE;
}
