/** Throwing a draft by the AI away (#577): asked first, then the server deletes it with its files. */
import { ROUTES } from "@c4visual/api-contract";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LeaveDialog } from "../../components/leave-dialog";
import { callApi, useSession } from "../../lib/api";
import { useDrafts } from "../../lib/drafts-context";
import { documentDraftKey, documentDraftsQuery, isDraftGone } from "./ai-draft-data";
import { keptAiDrafts } from "./document-draft";

/** Deletes a draft on the server and in this browser, and what the app knows of it. */
export function useDiscardDraft() {
  const queryClient = useQueryClient();
  const drafts = useDrafts();
  const user = useSession().data?.user.id;
  return useMutation({
    mutationFn: async (id: string) => {
      await callApi(ROUTES.discardDocumentDraft, { params: { id } }).catch((error: unknown) => {
        // Gone already is what was asked for.
        if (!isDraftGone(error)) throw error;
      });
      if (user !== undefined)
        for (const kept of await keptAiDrafts(drafts, user))
          if (kept.id === id) await drafts.replace(user, kept.slot, undefined);
      return id;
    },
    onSuccess: (id) => {
      queryClient.removeQueries({ queryKey: documentDraftKey(id) });
      void queryClient.invalidateQueries({ queryKey: documentDraftsQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: KEPT_AI_DRAFTS });
    },
  });
}

const KEPT_AI_DRAFTS = ["kept-ai-drafts"];

/** The texts of the AI this browser keeps for the user: also those whose draft the server has deleted by now. */
export function useKeptAiDrafts() {
  const drafts = useDrafts();
  const user = useSession().data?.user.id;
  return useQuery({
    queryKey: [...KEPT_AI_DRAFTS, user],
    queryFn: user === undefined ? skipToken : () => keptAiDrafts(drafts, user),
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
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
