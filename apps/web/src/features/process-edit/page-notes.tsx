/** The notes above the process editor's diagram: why it only reads, and what a save or the session did. */

import { LOGIN_PAGE_PATH } from "@c4visual/api-contract";
import { Link } from "@tanstack/react-router";
import { Trans, useTranslation } from "react-i18next";
import { useRefNavigation } from "../../components/shell/use-ref-navigation";
import { Button } from "../../components/ui/button";
import { DEFAULT_REF, refDisplayName } from "../../lib/refs";
import { Note } from "../editor/note";
import { useRefName } from "../scenarios/archived-scenarios";
import { otherRefSearch } from "../scenarios/ref-search";
import type { ProcessReadOnlyReason } from "./access";

/** A proposal created while the user went on editing: its note links its journey. */
export interface KeptProposal {
  readonly number: number;
  readonly ref: string;
}

/**
 * "Vorschlag #13 angelegt.": the save was answered after its dialog was closed, and the drawing or
 * the links changed meanwhile. The work stays here unsaved; the note's one action
 * opens the proposal's journey. The read-only note's look (ProcessEdit designs).
 */
export function KeptProposalNote(props: {
  readonly kept: KeptProposal;
  readonly id: string;
  readonly currentRef: string;
}) {
  const { t } = useTranslation();
  return (
    <Note
      action={
        <Button asChild>
          <Link
            to="/r/$ref/process/$id"
            params={{ ref: props.kept.ref, id: props.id }}
            search={otherRefSearch(props.currentRef, props.kept.ref)}
          >
            {t("processEdit.save.proposedKept.open")}
          </Link>
        </Button>
      }
    >
      <b className="text-text">
        {t("editor.save.proposedKept.label", { number: props.kept.number })}
      </b>{" "}
      {t("editor.save.proposedKept.text")}
    </Note>
  );
}

/**
 * "Sitzung beendet.": the session ended under unsaved work and the user chose "Weiter bearbeiten".
 * The work stays on the page; the note's one action opens the sign-in in a new tab, and
 * back here the page finds the new session (`useHeldSession`) and the note goes. The read-only
 * note's look (ProcessEdit designs).
 */
export function SessionEndedNote(props: {
  /** Of another page that keeps its work; default: the process editor's. */
  readonly text?: string;
}) {
  const { t } = useTranslation();
  return (
    <Note
      action={
        <Button asChild>
          <Link to={LOGIN_PAGE_PATH} target="_blank" rel="noopener">
            {t("processEdit.sessionEnded.openSignIn")}
          </Link>
        </Button>
      }
    >
      <b className="text-text">{t("processEdit.sessionEnded.label")}</b>{" "}
      {props.text ?? t("processEdit.sessionEnded.note")}
    </Note>
  );
}

/**
 * "Prozess nicht mehr vorhanden.": the ref's head no longer has the process (its id renamed, or
 * deleted) while the page holds unsaved work. The work stays on the page until the user discards
 * it or leaves; the read-only note's look (ProcessEdit designs).
 */
export function GoneNote(props: {
  readonly name: string;
  readonly currentRef: string;
  /** The save goes as a proposal onto the loaded commit (`goneSaveMode`); else nothing saves. */
  readonly proposes: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Note>
      <b className="text-text">{t("processEdit.gone.label")}</b>{" "}
      {t("processEdit.gone.text", { name: props.name, ref: refDisplayName(props.currentRef) })}{" "}
      {t(props.proposes ? "processEdit.gone.propose" : "processEdit.gone.noSave")}
    </Note>
  );
}

/**
 * Why the page is read-only, with the one action that helps: without the right to edit the
 * process, back to the journey; on a snapshot or commit id, to `main`.
 */
export function ReadOnlyNote(props: {
  readonly reason: ProcessReadOnlyReason;
  readonly currentRef: string;
  readonly id: string;
  readonly department: string;
}) {
  const { t } = useTranslation();
  const switchRef = useRefNavigation();
  const refName = useRefName(props.currentRef);
  const lead = <b className="text-text">{t("processEdit.readOnly.label")}</b>;
  if (
    props.reason === "viewer" ||
    props.reason === "department" ||
    props.reason === "proposal" ||
    props.reason === "interview"
  ) {
    return (
      <Note
        action={
          <Button asChild>
            <Link to="/r/$ref/process/$id" params={{ ref: props.currentRef, id: props.id }}>
              {t("processEdit.page.toJourney")}
            </Link>
          </Button>
        }
      >
        {lead}{" "}
        {props.reason === "proposal"
          ? t("processEdit.readOnly.proposal")
          : props.reason === "interview"
            ? t("processEdit.readOnly.interview")
            : t("processEdit.readOnly.role", { department: props.department })}
      </Note>
    );
  }
  return (
    <Note
      action={
        <Button onClick={() => switchRef(DEFAULT_REF)}>{t("processEdit.readOnly.toMain")}</Button>
      }
    >
      {lead}{" "}
      <Trans
        i18nKey={
          props.reason === "commit"
            ? "processEdit.readOnly.commit"
            : props.reason === "demo"
              ? "processEdit.readOnly.demo"
              : "processEdit.readOnly.snapshot"
        }
        values={{ ref: refName }}
        components={{ ref: <span className="font-mono text-xs" /> }}
      />
    </Note>
  );
}
