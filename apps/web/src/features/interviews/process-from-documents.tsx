/**
 * „Prozess daraus entwerfen“ (#579): on the page „Anleitungen“, beside the documents without a process. The person
 * chooses documents of one department; a KeyUser goes on to the own interview, an Expert or admin to the invitation
 * with the documents filled in. Nothing is sent to the provider here.
 */
import {
  INTERVIEW_DOCUMENT_LIMITS,
  InterviewDocumentRefusal,
  ROUTES,
  roleAllows,
  type Session,
} from "@c4visual/api-contract";
import { type DocumentKey, elementsOfKind, type ModelDocument, type OrgKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { ApiRequestError, useSession } from "../../lib/api";
import { showsEditEntries } from "../../preferences/audience";
import { useAudience } from "../../preferences/audience-provider";
import { INPUT } from "../admin/role-fields";
import type { Compiled } from "../views/compiled";
import { enumLabel, nameOf, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import { canManageInvitations, invitationProblem } from "./invitations";
import { interviewDocumentChoicesQuery, useStartInterview } from "./queries";

/** The departments whose documents the person may start from, by how: an own interview or an invitation. */
function mayStart(session: Session | undefined, department: OrgKey): boolean {
  return (
    canManageInvitations(session) ||
    (roleAllows(ROUTES.startOwnInterview.role, session?.role) &&
      session?.departments.includes(department) === true)
  );
}

/** The departments' documents about nothing yet, for the departments the person may start from. */
function documentsWithoutProcess(
  compiled: Compiled,
  session: Session | undefined,
  locale: string,
): { readonly department: OrgKey; readonly documents: readonly ModelDocument[] }[] {
  const { compare } = new Intl.Collator(locale, { numeric: true });
  const groups = new Map<OrgKey, ModelDocument[]>();
  for (const document of elementsOfKind(compiled.model, "document")) {
    const { department } = document;
    if (department === undefined || document.describes.length > 0) continue;
    if (!mayStart(session, department)) continue;
    groups.set(department, [...(groups.get(department) ?? []), document]);
  }
  return [...groups]
    .map(([department, documents]) => ({
      department,
      documents: documents.toSorted((a, b) => compare(a.name, b.name)),
    }))
    .toSorted((a, b) =>
      compare(nameOf(compiled.model, a.department), nameOf(compiled.model, b.department)),
    );
}

export function ProcessFromDocumentsButton(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  /** The department the page is filtered by: the dialog opens with it. */
  readonly department?: OrgKey | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const session = useSession().data;
  const { audience } = useAudience();
  const [open, setOpen] = useState(false);
  const offered = useMemo(
    () => documentsWithoutProcess(props.compiled, session, locale),
    [props.compiled, session, locale],
  );
  const available =
    props.currentRef === "main" &&
    session?.aiUses?.processDrafts === true &&
    showsEditEntries(audience) &&
    offered.some(({ documents }) => documents.some(({ content }) => content !== undefined));
  if (!available) return null;
  return (
    <>
      <Button className="self-start whitespace-normal" onClick={() => setOpen(true)}>
        {t("interview.documents.action")}
      </Button>
      {open && (
        <ProcessFromDocumentsDialog
          compiled={props.compiled}
          offered={offered}
          initial={props.department}
          session={session}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Why the server refused the choice, and the open interview it names. */
function refusalOf(error: unknown): {
  readonly reason?: InterviewDocumentRefusal;
  readonly interviewId?: string;
} {
  if (!(error instanceof ApiRequestError)) return {};
  const details = (error.details ?? {}) as { reason?: unknown; interviewId?: unknown };
  const reason = InterviewDocumentRefusal.safeParse(details.reason);
  return {
    ...(reason.success ? { reason: reason.data } : {}),
    ...(typeof details.interviewId === "string" ? { interviewId: details.interviewId } : {}),
  };
}

function ProcessFromDocumentsDialog(props: {
  readonly compiled: Compiled;
  readonly offered: ReturnType<typeof documentsWithoutProcess>;
  readonly initial: OrgKey | undefined;
  readonly session: Session | undefined;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const navigate = useNavigate();
  const id = useId();
  const { model } = props.compiled;
  // What was offered when the dialog opened: a reload of the model never takes a choice away.
  const [offered] = useState(props.offered);
  const [department, setDepartment] = useState<OrgKey | undefined>(
    () =>
      offered.find((item) => item.department === props.initial)?.department ??
      offered[0]?.department,
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const choices = useQuery(interviewDocumentChoicesQuery(department));
  const start = useStartInterview(props.session?.user.id ?? "");
  const invites = canManageInvitations(props.session);
  const bytes = new Map(
    choices.data?.documents.map((item) => [item.document as string, item.bytes]),
  );
  const documents = offered.find((item) => item.department === department)?.documents ?? [];
  const selected = documents.filter(({ key }) => chosen.has(key) && bytes.has(key));
  const total = selected.reduce((sum, { key }) => sum + (bytes.get(key) ?? 0), 0);
  const { documents: max, textBytes } = INTERVIEW_DOCUMENT_LIMITS;
  const problem =
    selected.length > max
      ? t("interview.documents.tooMany", { max })
      : total > textBytes
        ? t("interview.documents.tooLong")
        : undefined;
  // Small texts with a decimal, so the sizes shown and their sum agree; a large one never reads smaller than it is.
  const number = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 });
  const kilobytes = (bytes: number) =>
    bytes > 0 && bytes < 1000
      ? t("interview.documents.sizeSmall")
      : number.format(bytes < 10_000 ? bytes / 1000 : Math.ceil(bytes / 1000));
  const go = () => {
    if (department === undefined || selected.length === 0 || problem !== undefined) return;
    const keys = selected.map(({ key }) => key as DocumentKey);
    if (invites) {
      void navigate({
        to: "/r/$ref/review/interviews",
        params: { ref: "main" },
        search: { inviteDepartment: department, inviteDocuments: keys },
      });
      return;
    }
    start.mutate(
      { department, documents: keys },
      {
        onSuccess: ({ invitation }) =>
          void navigate({ to: "/interviews/$id", params: { id: invitation.id } }),
      },
    );
  };
  const refusal = start.isError ? refusalOf(start.error) : {};
  return (
    <Dialog open onOpenChange={(open) => !open && !start.isPending && props.onClose()}>
      <DialogContent className="max-h-[calc(100vh-108px)] w-[600px] overflow-y-auto">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("interview.documents.title")}</DialogTitle>
          <DialogDescription className="mt-1">
            {t("interview.documents.description")}
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-4 px-[18px] py-4">
          {offered.length > 1 && (
            <label className="flex flex-col gap-1.5" htmlFor={`${id}-department`}>
              <span className="font-semibold text-xs">{t("interview.documents.department")}</span>
              <select
                id={`${id}-department`}
                className={INPUT}
                value={department ?? ""}
                disabled={start.isPending}
                onChange={(event) => {
                  setDepartment(event.currentTarget.value as OrgKey);
                  // One interview is about one department.
                  setChosen(new Set());
                  start.reset();
                }}
              >
                {offered.map((item) => (
                  <option key={item.department} value={item.department} lang={content}>
                    {nameOf(model, item.department)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className="mb-1.5 p-0 font-semibold text-xs">
              {t("interview.documents.choose")}
            </legend>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {documents.map((document) => {
                const size = bytes.get(document.key);
                const reason =
                  document.url !== undefined
                    ? t("interview.documents.elsewhere")
                    : choices.isSuccess && size === undefined
                      ? t("interview.documents.noText")
                      : undefined;
                const hint = `${id}-${document.key}`;
                return (
                  <li key={document.key} data-document={document.key}>
                    <label className="flex min-h-9 items-start gap-2.5 py-1.5 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 accent-accent"
                        checked={size !== undefined && chosen.has(document.key)}
                        disabled={size === undefined || start.isPending}
                        aria-describedby={hint}
                        onChange={(event) => {
                          const next = new Set(chosen);
                          if (event.currentTarget.checked) next.add(document.key);
                          else next.delete(document.key);
                          setChosen(next);
                          start.reset();
                        }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="break-words" lang={content}>
                          {document.name}
                        </span>
                        {document.documentKind === "test_case" && (
                          <Chip className="ml-2">
                            {enumLabel(pt, "documentKind", document.documentKind)}
                          </Chip>
                        )}
                        <span id={hint} className="block text-[13px] text-text-3">
                          {reason ??
                            (size === undefined
                              ? ""
                              : t("interview.documents.size", {
                                  size: kilobytes(size),
                                }))}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <p role="status" className="m-0 text-[13px] text-text-2">
            {t("interview.documents.chosen", {
              count: selected.length,
              max,
              size: kilobytes(total),
              maxSize: kilobytes(textBytes),
            })}
          </p>
          {problem !== undefined && <DialogNote role="alert">{problem}</DialogNote>}
          {choices.isError && (
            <DialogNote role="alert">
              {t("interview.documents.loadFailed")}{" "}
              <Button onClick={() => void choices.refetch()}>
                {t("interview.invitations.retry")}
              </Button>
            </DialogNote>
          )}
          {start.isError && (
            <DialogNote role="alert">
              {refusal.reason === "open_interview" ? (
                <>
                  {t("interview.documents.openInterview")}{" "}
                  {refusal.interviewId !== undefined && (
                    <Link to="/interviews/$id" params={{ id: refusal.interviewId }}>
                      {t("interview.documents.openLink")}
                    </Link>
                  )}
                </>
              ) : (
                t(
                  refusal.reason === "documents_disabled"
                    ? "interview.documents.disabled"
                    : refusal.reason === "documents_too_long"
                      ? "interview.documents.tooLong"
                      : refusal.reason !== undefined
                        ? "interview.documents.changed"
                        : invitationProblem(start.error),
                )
              )}
            </DialogNote>
          )}
          <p className="m-0 text-[13px] text-text-3">{t("interview.documents.notSent")}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={start.isPending} onClick={props.onClose}>
            {t("interview.invitations.back")}
          </Button>
          <Button
            variant="primary"
            disabled={selected.length === 0 || problem !== undefined || start.isPending}
            onClick={go}
          >
            {t(invites ? "interview.documents.toInvitation" : "interview.documents.toInterview")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
