import type { ProposalComment } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
/** Shared plain-text body; scoped invitees gain no ordinary action or anchor lookup. */
export function CommentContent({
  comment,
}: {
  readonly comment: Pick<ProposalComment, "deletedAt" | "body">;
}) {
  const { t } = useTranslation();
  return comment.deletedAt !== null ? (
    <p className="text-[13px] text-text-3 leading-[19px]">
      {t("proposals.review.conversation.deleted")}
    </p>
  ) : (
    <p className="whitespace-pre-line break-words text-[13px] text-text leading-[19px]">
      {comment.body}
    </p>
  );
}
