import { type ColourProfile, ColourProfileName, isSameValue } from "@c4visual/api-contract";
import { type FormEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChangedNote, Changes, usePause } from "../../components/changed-note";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { orUnknown } from "../../lib/api";
import { ChangedMeanwhile, mayHaveComeIn, whySaveFailed } from "../../lib/changed-meanwhile";
import { Label } from "../views/ui/panel";
import {
  copyName,
  profileProblem,
  useCreateColourProfile,
  useDeleteColourProfile,
  useUpdateColourProfile,
} from "./colours";
import { INPUT } from "./role-fields";

/** What the name dialog does: a new empty profile, a copy, or a new name. */
export type NameDialogMode = "create" | "duplicate" | "rename";

const TITLES = {
  create: "admin.colours.dialog.createTitle",
  duplicate: "admin.colours.dialog.duplicateTitle",
  rename: "admin.colours.dialog.renameTitle",
} as const satisfies Record<NameDialogMode, string>;

const CONFIRMS = {
  create: "admin.colours.dialog.createConfirm",
  duplicate: "admin.colours.dialog.duplicateConfirm",
  rename: "admin.colours.dialog.renameConfirm",
} as const satisfies Record<NameDialogMode, string>;

/**
 * „Neues Profil“, „Profil duplizieren“ and „Profil umbenennen“ (520px, the parts of the admin
 * dialogs): one NAME field. A new profile starts with every value at Standard; a copy takes the
 * source's colours (`profile`, none: „Standard“'s) under "<Name> (Kopie)"; a rename keeps the
 * colours. A name another profile has, or „Standard“, is refused by the server (409): the field
 * says so and the dialog stays open.
 */
export function ProfileNameDialog(props: {
  readonly open: boolean;
  readonly mode: NameDialogMode;
  /** The source of a copy or the profile renamed; none: „Standard“. */
  readonly profile: ColourProfile | undefined;
  readonly profiles: readonly ColourProfile[];
  readonly standardName: string;
  readonly onClose: () => void;
  readonly onDone: (saved: ColourProfile, mode: NameDialogMode) => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="w-[520px]">
        {/* Mounted per opening: every opening starts with its own name. */}
        {props.open && <NameForm {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function NameForm(props: Parameters<typeof ProfileNameDialog>[0]) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const create = useCreateColourProfile();
  const update = useUpdateColourProfile();
  const { mode, profile } = props;
  const sourceName = profile?.name ?? props.standardName;
  const [name, setName] = useState(() =>
    mode === "rename"
      ? sourceName
      : mode === "duplicate"
        ? copyName(props.profiles, (n) =>
            t(n === 1 ? "admin.colours.dialog.copyName" : "admin.colours.dialog.copyNameN", {
              name: sourceName,
              n,
            }),
          )
        : "",
  );
  const [submitted, setSubmitted] = useState(false);
  /** Name and colours as they were seen: a new name takes back no colour, and no other name without a word (#1047). */
  const [seen, setSeen] = useState(() => ({ name: sourceName, colours: profile?.colours ?? {} }));
  const [since, setSince] = useState<{ readonly before: string; readonly now: string }>();
  const [sent, setSent] = useState<string>();
  const isPaused = usePause(since);
  const write = mode === "rename" ? update : create;
  const valid = ColourProfileName.safeParse(name).success;
  const problem =
    write.isError && !(write.error instanceof ChangedMeanwhile)
      ? profileProblem(write.error)
      : undefined;
  const invalid = (submitted && !valid) || problem === "taken";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (isPaused) return;
    if (!valid) return input.current?.focus();
    const done = (saved: ColourProfile) => props.onDone(saved, mode);
    if (mode === "rename" && profile !== undefined) {
      // One's own name, when the save before came in and only its answer got lost: the list says so.
      const listed = props.profiles.find(({ id }) => id === profile.id);
      const base = sent !== undefined && listed?.name === sent ? listed : seen;
      const show = ({ name: now, colours }: ColourProfile) => {
        setSince({ before: base.name, now });
        setSeen({ name: now, colours });
      };
      update.mutate(
        {
          id: profile.id,
          body: {
            ...{ name, colours: base.colours },
            seen: { name: base.name, colours: base.colours },
          },
          sent: sent === undefined ? undefined : { name: sent },
        },
        {
          // Typed as it was before, so the server kept the name another admin has given it.
          onSuccess: (saved) => (isSameValue(saved.name, name) ? done(saved) : show(saved)),
          onError: (error) => {
            if (mayHaveComeIn(error)) setSent(name.trim());
            if (error instanceof ChangedMeanwhile) show(error.now as ColourProfile);
          },
        },
      );
    } else {
      create.mutate(
        { name, colours: mode === "duplicate" ? (profile?.colours ?? {}) : {} },
        { onSuccess: done, onError: () => input.current?.focus() },
      );
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t(TITLES[mode])}</DialogTitle>
        <DialogDescription className="mt-1">
          {t(`admin.colours.dialog.${mode}Description`, { name: sourceName })}
        </DialogDescription>
      </div>
      <div className="flex flex-col gap-1.5 px-[18px] py-4">
        <label htmlFor={`${id}-name`}>
          <Label>{t("admin.colours.dialog.name")}</Label>
        </label>
        <input
          ref={input}
          id={`${id}-name`}
          className={INPUT}
          value={name}
          maxLength={60}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => {
            if (write.isError) write.reset();
            setName(event.currentTarget.value);
          }}
        />
        {invalid && (
          <p id={`${id}-error`} className="text-error-text text-sm">
            {t(
              problem === "taken" ? "admin.colours.nameTaken" : "admin.colours.dialog.nameInvalid",
            )}
          </p>
        )}
        {since !== undefined && (
          <ChangedNote isInPage title={t("admin.colours.dialog.notRenamed")} refusal={since}>
            <Changes all={[{ what: t("admin.colours.dialog.name"), ...since }]}>
              {t("admin.colours.dialog.renameAgain")}
            </Changes>
          </ChangedNote>
        )}
        {problem !== undefined && problem !== "taken" && (
          <DialogNote role="alert">
            {t(
              problem === "gone"
                ? "admin.colours.gone"
                : problem === "unknown"
                  ? "shell.unknown.list"
                  : whySaveFailed(write.error, "admin.errors.failed"),
            )}
          </DialogNote>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button type="button" onClick={props.onClose}>
          {t("admin.colours.dialog.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={write.isPending || isPaused}>
          {t(CONFIRMS[mode])}
        </Button>
      </div>
    </form>
  );
}

/**
 * „Profil „X“ löschen?“ (520px): who picked it sees the company default again; when it is the
 * company default, „Standard“ is the default afterwards. A 404 means it is gone already: the
 * dialog closes as after a delete.
 */
export function DeleteProfileDialog(props: {
  readonly profile: ColourProfile | undefined;
  readonly isDefault: boolean;
  readonly onClose: () => void;
  readonly onDeleted: (profile: ColourProfile) => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteColourProfile();
  const { profile } = props;
  const close = () => {
    remove.reset();
    props.onClose();
  };
  const failed = remove.isError && profileProblem(remove.error) !== "gone";
  return (
    <Dialog open={profile !== undefined} onOpenChange={(open) => !open && close()}>
      <DialogContent className="w-[520px]">
        {profile !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>
                {t("admin.colours.dialog.deleteTitle", { name: profile.name })}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {t("admin.colours.dialog.deleteDescription")}
              </DialogDescription>
              {props.isDefault && (
                <p className="mt-1 text-sm text-text-3">
                  {t("admin.colours.dialog.deleteDefault")}
                </p>
              )}
            </div>
            {failed && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">
                  {t(orUnknown(remove.error, "admin.errors.failed"))}
                </DialogNote>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={close}>{t("admin.colours.dialog.cancel")}</Button>
              <Button
                variant="primary"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(profile.id, {
                    onSuccess: () => {
                      remove.reset();
                      props.onDeleted(profile);
                    },
                    onError: (error) => {
                      if (profileProblem(error) !== "gone") return;
                      remove.reset();
                      props.onDeleted(profile);
                    },
                  })
                }
              >
                {t("admin.colours.dialog.deleteConfirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
