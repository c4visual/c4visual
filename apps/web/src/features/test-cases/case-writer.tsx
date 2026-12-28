/**
 * The chosen test cases one beside the other (#578): each is corrected in the editor of #568, and all are saved together as one
 * change. Before that the server remembers which texts came from the AI; nothing is saved by itself.
 */
import { ROUTES } from "@c4visual/api-contract";
import { type DocumentKey, type OrgKey, type Process, takenByDocuments } from "@c4visual/model";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { callApi } from "../../lib/api";
import { cn } from "../../lib/utils";
import { besideQuery, pathsOf } from "../document-editor/beside";
import { DetailsForm } from "../document-editor/details-form";
import { missingIn } from "../document-editor/document-change";
import { type DocumentChange, SaveDocumentDialog } from "../document-editor/save-dialog";
import { treeOf } from "../document-editor/schema";
import { type EditorHandle, VisualEditor } from "../document-editor/visual-editor";
import { approvesDocuments } from "../documents/document-access";
import { openPoints } from "../documents/open-points";
import type { EditSubmitModes, EditSubmitted } from "../edit/submit";
import { editPreviewsKey } from "../edit/use-edit";
import type { HeldSession } from "../process-edit/held-session";
import { type Compiled, commitWorkspaceQuery } from "../views/compiled";
import { Panel } from "../views/ui/panel";
import { sourceNames } from "./cases";
import { chosenCases, newTestCases, type TestCaseWork, textOf, type WrittenCase } from "./written";

const NO_PICTURES = new Map();

/** What is sent: the change of the dialog, and each text with the document it becomes. */
interface Sending {
  readonly change: DocumentChange;
  readonly texts: readonly { readonly document: DocumentKey; readonly text: string }[];
}

export function CaseWriter(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly process: Process;
  readonly work: TestCaseWork;
  readonly onWork: (work: TestCaseWork) => void;
  /** `undefined`: nothing can be saved here (any more). */
  readonly modes: EditSubmitModes | undefined;
  readonly held: HeldSession;
  readonly saved: boolean;
  readonly onSaved: () => void;
  readonly onClose: (submitted: EditSubmitted) => void;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const queryClient = useQueryClient();
  const { currentRef, compiled, process, work, onWork, modes, held } = props;
  const cases = useMemo(() => chosenCases(work), [work]);
  const [shown, setShown] = useState<number>();
  const current = cases.find(({ index }) => index === shown) ?? cases[0];
  const nameField = useRef<HTMLInputElement>(null);
  const handle = useRef<EditorHandle>(undefined);
  const [sending, setSending] = useState<Sending>();
  const [opening, setOpening] = useState(false);
  const files = useQuery(commitWorkspaceQuery(compiled.commit));
  const missing = cases
    .map((entry) => missingIn(entry.value, textOf(entry).trim() !== ""))
    .find((one) => one !== undefined);
  const locked = props.saved || opening;

  const update = (index: number, change: Partial<Pick<WrittenCase, "value" | "doc">>) =>
    onWork({
      ...work,
      written: work.written.map((entry) =>
        entry.index === index ? { ...entry, ...change } : entry,
      ),
    });
  const remove = (index: number) => {
    const picked = work.picked.filter((other) => other !== index);
    onWork({ ...work, picked, writing: picked.length > 0 });
  };
  const openSave = async () => {
    if (files.data === undefined) return;
    setOpening(true);
    try {
      const beside = await queryClient
        .fetchQuery(besideQuery(currentRef))
        // Without an answer it goes on: two of one name are then found at the merge.
        .catch(() => undefined);
      const made = newTestCases(
        cases,
        takenByDocuments(
          [compiled.model, ...(beside?.models ?? [])],
          [...pathsOf(files.data), ...(beside?.paths ?? [])],
          beside?.proposed ?? [],
        ),
        held.session?.defaultLocale,
      );
      const open = cases
        .map(({ value, doc }) => ({ name: value.name.trim(), points: openPoints(treeOf(doc)) }))
        .filter(({ points }) => points > 0);
      // What a person made of a case may belong elsewhere by now: then the preview names what is saved.
      const areOfProcess = cases.every(
        ({ value }) =>
          value.kind === "test_case" && value.targets.some(({ target }) => target === process.key),
      );
      const [first, ...more] = made.map(({ place, text }) => ({ path: place.file, content: text }));
      if (first === undefined) return;
      // Planned on the version as it is now, not as it was when the dialog was open before.
      queryClient.removeQueries({ queryKey: editPreviewsKey(currentRef) });
      setSending({
        change: {
          name: cases[0]?.value.name.trim() ?? "",
          document: undefined,
          operations: made.map(({ operation }) => operation),
          text: first,
          more,
          base: null,
          title:
            cases.length > 1 && areOfProcess
              ? t("testCases.write.title", { count: cases.length, process: process.name })
              : undefined,
          openPoints: open.reduce((sum, { points }) => sum + points, 0),
          openIn: cases.length > 1 ? open.map(({ name }) => name) : undefined,
        },
        texts: made.map(({ place, text }) => ({ document: place.key, text })),
      });
    } finally {
      setOpening(false);
    }
  };
  const texts = sending?.texts;
  const before = useCallback(async () => {
    if (texts !== undefined) await callApi(ROUTES.markAiTexts, { body: { texts: [...texts] } });
  }, [texts]);
  const onChanged = useCallback(() => setSending(undefined), []);
  if (current === undefined) return null;
  const proposed = work.cases[current.index];
  const sources = proposed === undefined ? [] : sourceNames(proposed, work.basis.documents);
  const reason =
    modes === undefined
      ? t("testCases.page.notAllowed")
      : missing === undefined
        ? undefined
        : t(missing === "name" ? "testCases.write.missingName" : "testCases.write.missingText");
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-text-2">
        {t("testCases.write.intro")} {t("documents.aiDraft.panel.names")}
      </p>
      <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Panel aria-label={t("testCases.write.cases")} title={t("testCases.write.cases")}>
            <ul className="m-0 flex list-none flex-col p-0">
              {cases.map((entry) => {
                const open = openPoints(treeOf(entry.doc));
                const name = entry.value.name.trim() || t("testCases.write.unnamed");
                const isShown = entry === current;
                return (
                  <li
                    key={entry.index}
                    data-written-case={entry.index}
                    className={cn(
                      "flex items-start gap-2 border-border border-b px-[18px] py-2.5 last:border-b-0",
                      isShown && "bg-surface-subtle",
                    )}
                  >
                    <button
                      type="button"
                      aria-current={isShown ? "true" : undefined}
                      onClick={() => setShown(entry.index)}
                      className="min-h-9 min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-sm text-text hover:text-accent"
                    >
                      <span lang={content} className="block break-words font-semibold">
                        {name}
                      </span>
                      {open > 0 && (
                        <span className="block text-[13px] text-text-muted">
                          {t("testCases.pick.openResults", { count: open })}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => remove(entry.index)}
                      className="min-h-9 cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent hover:text-accent-hover"
                    >
                      {t("testCases.write.remove")}
                      <span className="sr-only">: {name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel aria-label={t("testCases.write.sources")} title={t("testCases.write.sources")}>
            {sources.length === 0 ? (
              <p className="m-0 px-[18px] py-4 text-sm">{t("testCases.write.sourcesNone")}</p>
            ) : (
              <ul
                lang={content}
                className="m-0 flex list-disc flex-col gap-1 py-4 pr-[18px] pl-9 text-sm"
              >
                {sources.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <DetailsForm
            key={`details-${current.index}`}
            compiled={compiled}
            value={current.value}
            onChange={(value) => update(current.index, { value })}
            places={undefined}
            disabled={locked}
            nameField={nameField}
          />
          <section
            aria-label={t("documents.write.text")}
            className="min-w-0 rounded-xl border border-border bg-surface"
          >
            <VisualEditor
              key={current.index}
              doc={current.doc}
              pictures={NO_PICTURES}
              disabled={locked}
              label={t("documents.write.text")}
              language={content}
              handle={handle}
              onChange={(doc) => update(current.index, { doc })}
              empty={null}
            />
          </section>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          className="mr-auto"
          disabled={locked}
          onClick={() => onWork({ ...work, writing: false })}
        >
          {t("testCases.write.back")}
        </Button>
        {reason !== undefined && (
          <span id="test-cases-reason" className="text-[13px] text-text-3">
            {reason}
          </span>
        )}
        <Button
          variant="primary"
          disabled={reason !== undefined || locked || files.data === undefined}
          aria-describedby={reason === undefined ? undefined : "test-cases-reason"}
          onClick={() => void openSave()}
        >
          {t("testCases.write.save")}
        </Button>
      </div>
      {sending !== undefined && modes !== undefined && (
        <SaveDocumentDialog
          currentRef={currentRef}
          compiled={compiled}
          change={sending.change}
          modes={modes}
          approves={approvesDocuments(process.department, modes, held.session?.departments)}
          writer={held.session}
          before={before}
          onChanged={onChanged}
          onSaved={props.onSaved}
          onClose={(submitted) => {
            setSending(undefined);
            if (submitted !== undefined) props.onClose(submitted);
          }}
        />
      )}
    </div>
  );
}
