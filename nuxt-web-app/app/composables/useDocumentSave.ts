import type { FetchError } from "ofetch";
import {
  getAllowedFileExtensions,
  getFileAcceptAttribute,
} from "~/utils/file-format";

type SavePhase = "step1" | "single-send" | "step2-save" | "step2-send";
const ORIENTATION_STATUS_DELAY_MS = 3000;

export function useDocumentSave(
  props: { entiteId: number; idD: string; fluxType?: string },
  state: {
    isNew: Ref<boolean>;
    createdDocId: Ref<string | null>;
    formData: Ref<FormData>;
    pendingFiles: Ref<Record<string, File[]>>;
    tabs: Ref<TabConfig[]>;
    fluxDef: Ref<FluxDetails>;
    hasStepTdt: Ref<boolean>;
    currentStep: Ref<number>;
    step2Ready: Ref<boolean>;
    typePieceItems: Ref<{ piece: string; label: string }[]>;
    fetchTypePieceMeta: () => Promise<
      { ok: true; data: TypePieceMeta } | { ok: false; error: string }
    >;
    buildTypePieceItems: (data: TypePieceMeta) => void;
  }
) {
  const queryClient = useQueryClient();
  const apiFetch = useApiFetch();
  const saveError = ref<string | null>(null);
  // Quel bouton précisément est en cours (pour n'afficher le spinner que sur celui-ci,
  // `saving` restant vrai pour les deux tant que la mutation tourne, afin de les désactiver)
  const activePhase = ref<SavePhase | null>(null);
  const waitingForOrientationStatus = ref(false);

  async function ensureDocExists(): Promise<string> {
    if (!state.isNew.value) return props.idD;
    if (state.createdDocId.value) return state.createdDocId.value;

    const response = await apiFetch<DocumentDetail>(
      `/entite/${props.entiteId}/document`,
      {
        method: "POST",
        body: { flux_type: props.fluxType, doc_info: {} },
      }
    );
    state.createdDocId.value = response.info.id_d;
    return state.createdDocId.value;
  }

  const { mutateAsync: saveDoc, isPending: saving } = useMutation({
    mutationFn: async (opts: { phase: SavePhase }) => {
      const idD = await ensureDocExists();
      const wantsTypePieceMeta =
        opts.phase === "step1" && state.hasStepTdt.value;

      if (opts.phase === "step1" || opts.phase === "single-send") {
        const textData: Record<string, string> = {};
        for (const tab of state.tabs.value) {
          for (const key of tab.fields) {
            const def = state.fluxDef.value[key];
            if (!def || def.type === "file" || key === "type_piece") continue;
            if (state.formData.value[key] !== undefined)
              textData[key] = state.formData.value[key];
          }
        }

        const patchPromise = apiFetch(
          `/entite/${props.entiteId}/document/${idD}`,
          {
            method: "PATCH",
            body: { doc_info: textData },
          }
        );

        // Chaque champ fichier est uploadé en parallèle des autres (et du PATCH ci-dessus)
        // plutôt qu'en séquence.
        const uploadPromises = Object.entries(state.pendingFiles.value)
          .filter(([, files]) => files.length)
          .map(async ([key, files]) => {
            const fieldDef = state.fluxDef.value[key];
            const isMultiple = fieldDef?.multiple ?? false;
            const form = new FormData();
            for (const file of files) form.append("files", file, file.name);

            try {
              await apiFetch(
                `/entite/${props.entiteId}/document/${idD}/file/${key}`,
                {
                  method: "POST",
                  query: isMultiple ? undefined : { replace: true },
                  body: form,
                }
              );
            } catch (e) {
              const err = e as FetchError;
              throw new Error(
                err?.data?.detail ??
                  `Erreur lors de l'upload du fichier (${err?.status ?? err?.response?.status ?? "?"})`,
                { cause: e }
              );
            }

            // Vide les fichiers en attente une fois uploadés (et reflète leur nom dans
            // formData) : resauvegarder sans ça les renverrait 2x, doublons Pastell à l'étape 2.
            const names = files.map((f) => f.name);
            state.formData.value[key] = isMultiple
              ? [
                  ...(Array.isArray(state.formData.value[key])
                    ? state.formData.value[key]
                    : []),
                  ...names,
                ]
              : names[0];
            state.pendingFiles.value[key] = [];
          });

        await Promise.all([patchPromise, ...uploadPromises]);
      }

      // Étape 2 (classification des pièces) : la valeur a été finalisée dans formData
      // juste avant l'appel (cf. finalizeTypePiece), on la patch ici.
      if (opts.phase === "step2-save" || opts.phase === "step2-send") {
        const typePiece = state.formData.value.type_piece;
        if (typePiece) {
          const rawPieces = Array.isArray(typePiece) ? typePiece : [typePiece];
          const codes = rawPieces.map((piece: string) => {
            if (!piece.endsWith(")")) return piece;

            const openingParenthesis = piece.lastIndexOf("(");
            if (
              openingParenthesis < 0 ||
              openingParenthesis === piece.length - 1
            ) {
              return piece;
            }

            return piece.slice(openingParenthesis + 1, -1);
          });
          await apiFetch(
            `/entite/${props.entiteId}/document/${idD}/externalData/type_piece`,
            {
              method: "PATCH",
              body: codes,
            }
          );
        }
      }

      if (opts.phase === "step2-send" || opts.phase === "single-send") {
        try {
          await apiFetch(`/entite/${props.entiteId}/documents/perform_action`, {
            method: "POST",
            body: { document_ids: idD, action: "orientation" },
          });
        } catch (e) {
          const err = e as FetchError;
          const detail = err?.data?.detail ?? err?.message;
          throw new Error(
            `Document enregistré, mais l'envoi a échoué${detail ? ` : ${detail}` : ""}.`,
            { cause: e }
          );
        }
      }

      // Flux TDT : bascule vers l'étape 2 après l'étape 1. Nécessite le fichier acte déjà
      // présent côté Pastell, donc appelé après les uploads ci-dessus, pas en parallèle.
      if (wantsTypePieceMeta) {
        const metaResult = await state.fetchTypePieceMeta();
        if (!metaResult.ok) throw new Error(metaResult.error);
        state.buildTypePieceItems(metaResult.data);
        return { idD, nextStep: 2 };
      }

      return { idD, nextStep: null };
    },
    onSuccess: async ({ idD, nextStep }) => {
      const documentQueryKey = ["document", props.entiteId, idD];
      await queryClient.invalidateQueries({ queryKey: documentQueryKey });

      if (!nextStep) {
        // Pastell peut terminer l'orientation après la réponse POST. Attendre
        // avant le GET évite de remettre en cache un état intermédiaire.
        waitingForOrientationStatus.value = true;
        await new Promise((resolve) =>
          setTimeout(resolve, ORIENTATION_STATUS_DELAY_MS)
        );
        try {
          await queryClient.refetchQueries({ queryKey: documentQueryKey });
        } finally {
          waitingForOrientationStatus.value = false;
        }
      }

      if (nextStep) {
        state.currentStep.value = nextStep;
        return;
      }
      await navigateTo(
        `/org/${props.entiteId}/document/${idD}?type=${props.fluxType ?? ""}`
      );
    },
    onError: (e: FetchError) => {
      saveError.value =
        e?.data?.detail ?? e?.message ?? "Erreur lors de la sauvegarde";
    },
  });

  function validateBeforeSave(): boolean {
    saveError.value = null;

    const numeroActeError = validateNumeroActe(
      state.formData.value.numero_de_lacte
    );
    if (numeroActeError) {
      saveError.value = `Numéro d'acte : ${numeroActeError}`;
      return false;
    }
    const objetError = validateObjet(state.formData.value.objet);
    if (objetError) {
      saveError.value = `Objet : ${objetError}`;
      return false;
    }

    const allPendingFiles = Object.values(state.pendingFiles.value).flat();
    if (allPendingFiles.length) {
      for (const [key, files] of Object.entries(state.pendingFiles.value)) {
        if (!files.length) continue;
        const def = state.fluxDef.value[key];
        const accept = getFileAcceptAttribute(
          getAllowedFileExtensions(
            props.fluxType,
            state.formData.value.acte_nature,
            def?.multiple ?? false
          )
        );
        const invalid = findInvalidFileName(files, accept);
        if (invalid) {
          const formats = accept
            .split(",")
            .map((ext) => ext.trim().replace(".", "").toUpperCase())
            .join(", ");
          saveError.value = `Le fichier « ${invalid} » n'est pas dans un format accepté pour « ${def?.name ?? key.replace(/_/g, " ")} » (formats acceptés : ${formats}).`;
          return false;
        }
      }
      const duplicate = findDuplicateFileName(allPendingFiles);
      if (duplicate) {
        saveError.value = `Le fichier « ${duplicate} » est déposé plusieurs fois. Merci de ne pas télétransmettre 2 fois le même document (acte ou annexe), pour éviter les erreurs d'archivage.`;
        return false;
      }
      const totalSize = allPendingFiles.reduce((sum, f) => sum + f.size, 0);
      if (totalSize > MAX_TOTAL_FILES_SIZE_BYTES) {
        saveError.value = `La taille totale des documents (acte + annexes) dépasse 150 Mo (${(totalSize / (1024 * 1024)).toFixed(1)} Mo).`;
        return false;
      }
    }

    for (const tab of state.tabs.value) {
      for (const key of tab.fields) {
        const def = state.fluxDef.value[key];
        if (!def?.requis || key === "type_piece") continue;

        const isEmpty =
          def.type === "file"
            ? !state.pendingFiles.value[key]?.length &&
              !state.formData.value[key]
            : !state.formData.value[key] ||
              (Array.isArray(state.formData.value[key]) &&
                !state.formData.value[key].length) ||
              state.formData.value[key] === "";

        if (isEmpty) {
          saveError.value = `Le formulaire est incomplet : le champ « ${def.name ?? key.replace(/_/g, " ")} » est obligatoire.`;
          return false;
        }
      }
    }
    return true;
  }

  function finalizeTypePiece(): boolean {
    saveError.value = null;
    if (state.typePieceItems.value.some((item) => !item.label)) {
      saveError.value =
        "Veuillez sélectionner tous les types de fichiers requis.";
      return false;
    }
    state.formData.value.type_piece = state.typePieceItems.value.map(
      (item) => item.label
    );
    return true;
  }

  async function runSave(phase: SavePhase) {
    activePhase.value = phase;
    try {
      await saveDoc({ phase });
    } catch {
      // déjà géré par onError (saveError) ; on avale ici pour éviter une "unhandled rejection"
    } finally {
      activePhase.value = null;
    }
  }

  // Étape 1 (ou formulaire simple si le flux n'a pas d'étape TDT) : "Enregistrer" / "Étape suivante".
  // La transition vers l'étape 2 (si le flux a une étape TDT) est gérée dans la mutation elle-même.
  async function save() {
    // Rien n'a changé depuis l'étape 2 (Précédent puis Étape suivante sans modif) : évite
    // un PATCH/upload inutile et préserve les sélections de classification déjà faites.
    if (state.hasStepTdt.value && state.step2Ready.value) {
      state.currentStep.value = 2;
      return;
    }
    if (!validateBeforeSave()) return;
    await runSave("step1");
  }

  // "Enregistrer et envoyer" (flux sans étape TDT) / "Envoyer l'acte" (étape 2)
  async function sendActe() {
    if (state.hasStepTdt.value) {
      if (!finalizeTypePiece()) return;
      await runSave("step2-send");
    } else {
      if (!validateBeforeSave()) return;
      await runSave("single-send");
    }
  }

  // Étape 2 : "Enregistrer" (patch uniquement la classification des pièces)
  async function saveTypePiece() {
    if (!finalizeTypePiece()) return;
    await runSave("step2-save");
  }

  return {
    save,
    sendActe,
    saveTypePiece,
    saving,
    waitingForOrientationStatus,
    saveError,
    savingStep1: computed(() => saving.value && activePhase.value === "step1"),
    savingTypePiece: computed(
      () => saving.value && activePhase.value === "step2-save"
    ),
    sending: computed(
      () =>
        saving.value &&
        (activePhase.value === "step2-send" ||
          activePhase.value === "single-send")
    ),
  };
}
