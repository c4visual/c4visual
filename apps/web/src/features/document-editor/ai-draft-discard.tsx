/** Throwing a draft by the AI away (#577): asked first, then the server deletes it with its files. */
import { ROUTES } from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";
import { callApi } from "../../lib/api";
import { documentDraftKey, documentDraftsQuery, isDraftGone } from "./ai-draft-data";

/** Deletes a draft and what the app knows of it. */
export function useDiscardDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await callApi(ROUTES.discardDocumentDraft, { params: { id } }).catch((error: unknown) => {
        // Gone already is what was asked for.
        if (!isDraftGone(error)) throw error;
      });
      return id;
    },
    onSuccess: (id) => {
      queryClient.removeQueries({ queryKey: documentDraftKey(id) });
      void queryClient.invalidateQueries({ queryKey: documentDraftsQuery.queryKey });
    },
  });
}

export function DiscardDialog(props: {
  readonly open: boolean;
  readonly onDiscard: () => void;
  readonly onKeep: () => void;
}) {
  const { t } = useTranslation();
  return (
    <LeaveDialog
      open={props.open}
      title={t("documents.aiDraft.discard.title")}
      description={t("documents.aiDraft.discard.text")}
      leaveLabel={t("documents.aiDraft.discard.confirm")}
      keepLabel={t("documents.aiDraft.discard.keep")}
      onLeave={props.onDiscard}
      onKeep={props.onKeep}
    />
  );
}
