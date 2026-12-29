/** „Angaben“ of the writing page (#568): the name, the kind, who answers for the document and what it belongs to. */
import {
  type CompanyModel,
  type DocumentKind,
  type DocumentTarget,
  elementsOfKind,
  isElementKey,
  type OrgKey,
} from "@c4visual/model";
import { PlusIcon, XIcon } from "lucide-react";
import { type RefObject, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { catalogTarget } from "../documents/document-place";
import { documentAddress, processChoices, stepChoices } from "../documents/link-document";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import type { Compiled } from "../views/compiled";
import { enumLabel, findElement, nameOf, qualifiedName, usePlainT } from "../views/text";
import { Panel } from "../views/ui/panel";
import {
  type DocumentValue,
  kindsOf,
  type Place,
  type TargetValue,
  withPlace,
} from "./document-change";

const CONTROL = "min-h-10 px-2.5";

/** The catalog's systems, modules and interfaces a guide can be about. */
export function catalogChoices(model: CompanyModel, locale: string) {
  const { compare } = new Intl.Collator(locale);
  return elementsOfKind(model, "system", "module", "interface")
    .filter(({ key }) => catalogTarget(model, key) !== undefined)
    .map(({ key }) => ({
      key: key as DocumentTarget["target"],
      name: qualifiedName(model, key),
      isInterface: isElementKey(key, "interface"),
    }))
    .sort((a, b) => compare(a.name, b.name));
}

export function DetailsForm(props: {
  readonly compiled: Compiled;
  readonly value: DocumentValue;
  readonly onChange: (value: DocumentValue) => void;
  /** Who may answer for a new document; one that is there stays where it is. */
  readonly places: readonly Place[] | undefined;
  readonly disabled: boolean;
  readonly nameField: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { locale } = useLocale();
  const content = useContentLocale();
  const id = useId();
  const { value, disabled } = props;
  const { model } = props.compiled;
  const [left, setLeft] = useState(false);
  const set = (next: Partial<DocumentValue>) => props.onChange({ ...value, ...next });
  const placeName = (place: Place) =>
    place === "catalog" ? t("documents.write.details.systems") : nameOf(model, place);
  const kinds = kindsOf(value.place);
  const wrongAddress =
    left && value.url !== undefined && documentAddress(value.url) === undefined
      ? t("documents.link.urlInvalid")
      : undefined;
  const setTarget = (index: number, target: TargetValue) =>
    set({ targets: value.targets.map((other, at) => (at === index ? target : other)) });
  return (
    <Panel title={t("documents.write.details.title")} bodyClassName="px-[18px] py-4">
      <div className="grid items-start gap-x-5 gap-y-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className={LABEL}>
            {t("documents.write.details.name")}
          </label>
          <input
            ref={props.nameField}
            id={`${id}-name`}
            type="text"
            lang={content}
            maxLength={200}
            value={value.name}
            disabled={disabled}
            placeholder={t("documents.write.details.nameExample")}
            onChange={(event) => set({ name: event.currentTarget.value })}
            className={fieldClass(undefined, CONTROL)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-kind`} className={LABEL}>
              {t("documents.link.kind")}
            </label>
            <select
              id={`${id}-kind`}
              value={value.kind}
              disabled={disabled || kinds.length < 2}
              onChange={(event) => set({ kind: event.currentTarget.value as DocumentKind })}
              className={fieldClass(undefined, CONTROL)}
            >
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {enumLabel(pt, "documentKind", kind)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-place`} className={LABEL}>
              {t("documents.page.department")}
            </label>
            <select
              id={`${id}-place`}
              value={value.place}
              disabled={
                disabled ||
                props.places === undefined ||
                (props.places.length < 2 && value.place !== "")
              }
              onChange={(event) =>
                props.onChange(withPlace(value, event.currentTarget.value as Place | ""))
              }
              className={fieldClass(undefined, CONTROL)}
            >
              {value.place === "" && (
                <option value="">{t("documents.write.details.choosePlace")}</option>
              )}
              {(props.places ?? (value.place === "" ? [] : [value.place])).map((place) => (
                <option key={place} value={place}>
                  {placeName(place)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {value.url !== undefined && (
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <label htmlFor={`${id}-url`} className={LABEL}>
              {t("documents.link.url")}
            </label>
            <input
              id={`${id}-url`}
              type="url"
              maxLength={2000}
              value={value.url}
              disabled={disabled}
              aria-invalid={wrongAddress !== undefined}
              aria-describedby={wrongAddress === undefined ? undefined : `${id}-url-error`}
              onBlur={() => setLeft(true)}
              onChange={(event) => set({ url: event.currentTarget.value })}
              className={fieldClass(wrongAddress, CONTROL)}
            />
            <FieldError id={`${id}-url-error`} text={wrongAddress} />
          </div>
        )}
        {value.place !== "" && (
          <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0 md:col-span-2">
            <legend className={`${LABEL} mb-1.5 p-0`}>{t("documents.page.belongsTo")}</legend>
            {value.targets.map((target, index) => (
              <TargetRow
                // biome-ignore lint/suspicious/noArrayIndexKey: a row has nothing else of its own
                key={index}
                compiled={props.compiled}
                locale={locale}
                place={value.place as Place}
                target={target}
                number={index + 1}
                disabled={disabled}
                onChange={(next) => setTarget(index, next)}
                onRemove={() => set({ targets: value.targets.filter((_, at) => at !== index) })}
              />
            ))}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button
                className="min-h-9"
                disabled={disabled}
                onClick={() => set({ targets: [...value.targets, { target: "", step: "" }] })}
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                {t("documents.write.details.addTarget")}
              </Button>
              {!value.targets.some(({ target }) => target !== "") && (
                <span className="text-[13px] text-text-3">
                  {t(
                    value.place === "catalog"
                      ? "documents.write.details.noneSystems"
                      : "documents.write.details.none",
                  )}
                </span>
              )}
            </div>
          </fieldset>
        )}
      </div>
    </Panel>
  );
}

function TargetRow(props: {
  readonly compiled: Compiled;
  readonly locale: string;
  readonly place: Place;
  readonly target: TargetValue;
  readonly number: number;
  readonly disabled: boolean;
  readonly onChange: (target: TargetValue) => void;
  readonly onRemove: () => void;
}) {
  const { t } = useTranslation();
  const content = useContentLocale();
  const { place, target, number, disabled, compiled, locale } = props;
  const { model } = compiled;
  const inCatalog = place === "catalog";
  const systems = useMemo(
    () => (inCatalog ? catalogChoices(model, locale) : []),
    [inCatalog, model, locale],
  );
  const processes = useMemo(
    () =>
      inCatalog
        ? []
        : (processChoices(model, (department) => department === (place as OrgKey), locale)[0]
            ?.processes ?? []),
    [inCatalog, model, place, locale],
  );
  const offered: readonly { readonly key: string; readonly name: string }[] = inCatalog
    ? systems
    : processes;
  const chosen = target.target === "" ? undefined : findElement(model, target.target);
  const steps = chosen?.kind === "process" ? stepChoices(chosen, compiled.stepSequences) : [];
  // What the document names already stays a choice: an archived process, a step that is gone.
  const option = (key: string, name: string) => (
    <option key={key} value={key} lang={content}>
      {name}
    </option>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={t(
          inCatalog
            ? "documents.write.details.systemNumber"
            : "documents.write.details.processNumber",
          { number },
        )}
        value={target.target}
        disabled={disabled}
        onChange={(event) =>
          props.onChange({ target: event.currentTarget.value as TargetValue["target"], step: "" })
        }
        className={fieldClass(undefined, `${CONTROL} flex-[1_1_220px]`)}
      >
        <option value="">
          {t(inCatalog ? "documents.write.details.chooseSystem" : "documents.link.choose")}
        </option>
        {target.target !== "" &&
          !offered.some(({ key }) => key === target.target) &&
          option(target.target, qualifiedName(model, target.target))}
        {inCatalog ? (
          <>
            {systems
              .filter(({ isInterface }) => !isInterface)
              .map(({ key, name }) => option(key, name))}
            {systems.some(({ isInterface }) => isInterface) && (
              <optgroup label={t("documents.write.details.interfaces")}>
                {systems
                  .filter(({ isInterface }) => isInterface)
                  .map(({ key, name }) => option(key, name))}
              </optgroup>
            )}
          </>
        ) : (
          processes.map(({ key, name }) => option(key, name))
        )}
      </select>
      {!inCatalog && (
        <select
          aria-label={t("documents.write.details.stepNumber", { number })}
          value={target.step}
          disabled={disabled || target.target === ""}
          onChange={(event) => props.onChange({ ...target, step: event.currentTarget.value })}
          className={fieldClass(undefined, `${CONTROL} flex-[1_1_220px]`)}
        >
          <option value="">{t("documents.link.wholeProcess")}</option>
          {target.step !== "" &&
            !steps.some(({ id }) => id === target.step) &&
            option(target.step, target.step)}
          {steps.map((step) => option(step.id, step.name))}
        </select>
      )}
      <Button
        size="icon"
        disabled={disabled}
        aria-label={t("documents.write.details.removeTarget", { number })}
        title={t("documents.write.details.removeTarget", { number })}
        onClick={props.onRemove}
      >
        <XIcon aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}
