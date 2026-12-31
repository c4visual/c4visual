import {
  API_TOKEN_MAX_DAYS,
  ApiTokenName,
  allowedTokenScopes,
  type CreatedApiToken,
  DEFAULT_TOKEN_SCOPES,
  type TokenScope,
  type UserRole,
} from "@c4visual/api-contract";
import { XIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { cn } from "../../lib/utils";
import { Label, Segmented } from "../views/ui/panel";
import {
  type DaysProblem,
  daysProblem,
  EXPIRY_PRESETS,
  expiryDate,
  formatDate,
  gitSetup,
  setupLines,
} from "./api-tokens";
import { CodeBlock, CopyButton } from "./dialog-parts";
import { sortScopes, tokenProblem } from "./errors";
import { scopeList, useProblemText } from "./problem-text";
import { useCreateApiToken } from "./queries";

/**
 * "API-Token anlegen" (520px, docs/design/README.md): name, validity and the scopes the role
 * allows (`allowedTokenScopes`), then, in the same dialog, the new token shown once with its setup
 * lines. While the token shows, only × and "Fertig" close the dialog (not Esc, not a click
 * outside), and closing drops the secret: nothing keeps it. While it is created nothing closes
 * the dialog ("Abbrechen" disabled), so the answer always reaches the shown-once view.
 */
export function CreateTokenDialog(props: {
  readonly open: boolean;
  readonly role: UserRole;
  /** The session's `gitHttp` (`C4V_GIT_HTTP`): git lines and hints only while it is on. */
  readonly gitHttp: boolean;
  readonly mcpOAuth?: boolean;
  readonly onClose: () => void;
}) {
  const create = useCreateApiToken();
  const created = create.data;
  const close = () => {
    create.reset();
    props.onClose();
  };
  // While the token is created, too: its answer holds the one copy of the secret, and a closed
  // dialog would drop it while the server keeps the token.
  const holdsToken = create.isPending || created !== undefined;
  const keepOpen = (event: Event) => {
    if (holdsToken) event.preventDefault();
  };
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && !create.isPending && close()}>
      <DialogContent
        className="max-h-[calc(100vh-108px)] w-[520px] overflow-y-auto"
        onEscapeKeyDown={keepOpen}
        onInteractOutside={keepOpen}
      >
        {created === undefined ? (
          <TokenForm role={props.role} gitHttp={props.gitHttp} create={create} onCancel={close} />
        ) : (
          <CreatedToken
            token={created}
            role={props.role}
            gitHttp={props.gitHttp}
            mcpOAuth={props.mcpOAuth}
            onDone={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Preset = `${(typeof EXPIRY_PRESETS)[number]}` | "other";

const DAYS_PROBLEM_KEYS = {
  tooFew: "account.create.daysTooFew",
  tooMany: "account.create.daysTooMany",
  whole: "account.create.daysWhole",
} as const satisfies Record<DaysProblem, string>;

const INPUT =
  "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text placeholder:text-text-muted aria-[invalid=true]:border-error-line";

const CODE = { code: <code className="font-mono text-xs" /> };

function TokenForm(props: {
  readonly role: UserRole;
  readonly gitHttp: boolean;
  readonly create: ReturnType<typeof useCreateApiToken>;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const problemText = useProblemText();
  const id = useId();
  const { create, role } = props;
  const nameInput = useRef<HTMLInputElement>(null);
  const daysInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [preset, setPreset] = useState<Preset>("90");
  const [otherDays, setOtherDays] = useState("90");
  const [scopes, setScopes] = useState<readonly TokenScope[]>(DEFAULT_TOKEN_SCOPES);
  const [submitted, setSubmitted] = useState(false);

  const allowed = allowedTokenScopes(role);
  const git = gitSetup(role, props.gitHttp);
  const days =
    preset === "other" ? (otherDays.trim() === "" ? Number.NaN : Number(otherDays)) : +preset;
  const nameValid = ApiTokenName.safeParse(name).success;
  const localDays = daysProblem(days);
  const server = create.isError ? tokenProblem(create.error, role) : undefined;
  const nameInvalid = (submitted && !nameValid) || server?.kind === "name";
  const daysShown: DaysProblem | undefined =
    submitted && localDays !== undefined
      ? localDays
      : server?.kind === "days"
        ? (localDays ?? "tooMany")
        : undefined;
  const scopesInvalid = server?.kind === "scopes" ? server.allowed : undefined;
  const note =
    server === undefined || ["name", "days", "scopes"].includes(server.kind)
      ? undefined
      : server.kind === "unknown"
        ? t("account.create.unknown")
        : problemText(create.error);

  // An edit answers a refused request: the server's verdict no longer applies.
  const edited = () => {
    if (create.isError) create.reset();
  };

  const toggle = (scope: TokenScope, checked: boolean) => {
    edited();
    setScopes((current) =>
      sortScopes(checked ? [...current, scope] : current.filter((item) => item !== scope)),
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!nameValid) return nameInput.current?.focus();
    if (localDays !== undefined) return daysInput.current?.focus();
    create.mutate({ name: name.trim(), expiresInDays: days, scopes: sortScopes(scopes) });
  };

  const presets = [
    ...EXPIRY_PRESETS.map((count) => ({
      value: `${count}` as Preset,
      label: t("account.create.days", { count }),
    })),
    { value: "other" as const, label: t("account.create.other") },
  ];

  return (
    <form onSubmit={submit} noValidate>
      <div className="border-border border-b px-[18px] py-3.5">
        <DialogTitle>{t("account.create.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-5 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`}>
            <Label>{t("account.create.name")}</Label>
          </label>
          <input
            ref={nameInput}
            id={`${id}-name`}
            type="text"
            value={name}
            maxLength={200}
            onChange={(event) => {
              edited();
              setName(event.currentTarget.value);
            }}
            aria-invalid={nameInvalid}
            aria-describedby={`${id}-name-hint`}
            autoComplete="off"
            className={INPUT}
          />
          <p
            id={`${id}-name-hint`}
            role={nameInvalid ? "alert" : undefined}
            className={cn("text-xs", nameInvalid ? "text-error-text" : "text-text-3")}
          >
            {nameInvalid ? t("account.create.nameInvalid") : t("account.create.nameHint")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>
            <span aria-hidden="true">{t("account.create.validity")}</span>
          </Label>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              label={t("account.create.validity")}
              options={presets}
              value={preset}
              onChange={(value) => {
                edited();
                setPreset(value);
              }}
            />
            {preset === "other" && (
              <label className="inline-flex items-center gap-2 text-[13px] text-text-2">
                <input
                  ref={daysInput}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={API_TOKEN_MAX_DAYS}
                  step={1}
                  value={otherDays}
                  onChange={(event) => {
                    edited();
                    setOtherDays(event.currentTarget.value);
                  }}
                  aria-invalid={daysShown !== undefined}
                  aria-describedby={`${id}-expiry`}
                  className={cn(INPUT, "w-24")}
                />
                {t("account.create.daysField")}
              </label>
            )}
          </div>
          <p
            id={`${id}-expiry`}
            role={daysShown === undefined ? undefined : "alert"}
            className={cn("text-xs", daysShown === undefined ? "text-text-3" : "text-error-text")}
          >
            {daysShown !== undefined
              ? t(DAYS_PROBLEM_KEYS[daysShown], { max: API_TOKEN_MAX_DAYS })
              : localDays === undefined
                ? t("account.create.expiresOn", {
                    date: formatDate(locale, expiryDate(Date.now(), days)),
                  })
                : null}
          </p>
        </div>

        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0">
            <Label>{t("account.create.scopes")}</Label>
          </legend>
          {allowed.map((scope) => {
            const checked = scopes.includes(scope);
            return (
              <label key={scope} className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={checked}
                  // At least one scope stays checked.
                  disabled={checked && scopes.length === 1}
                  onChange={(event) => toggle(scope, event.currentTarget.checked)}
                  aria-describedby={`${id}-scope-${scope}`}
                  className="mt-0.5 size-4 shrink-0 accent-accent-fill"
                />
                <span className="flex flex-col">
                  <span className="font-medium text-[13px]">{t(`scope.${scope}`)}</span>
                  <span id={`${id}-scope-${scope}`} className="text-text-3 text-xs">
                    <ScopeHint scope={scope} git={git} />
                  </span>
                </span>
              </label>
            );
          })}
          {scopesInvalid !== undefined && (
            <p role="alert" className="text-error-text text-xs">
              {t("account.create.scopesInvalid", { allowed: scopeList(t, scopesInvalid) })}
            </p>
          )}
          {scopes.includes("commit") && <DialogNote>{t("account.create.commitNote")}</DialogNote>}
        </fieldset>

        {note !== undefined && <DialogNote role="alert">{note}</DialogNote>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button disabled={create.isPending} onClick={props.onCancel}>
          {t("account.create.cancel")}
        </Button>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {t("account.create.submit")}
        </Button>
      </div>
    </form>
  );
}

function ScopeHint(props: { readonly scope: TokenScope; readonly git: boolean }) {
  const key =
    props.scope === "commit"
      ? props.git
        ? "account.create.scopeHint.commitGit"
        : "account.create.scopeHint.commit"
      : props.scope === "propose"
        ? props.git
          ? "account.create.scopeHint.proposeGit"
          : "account.create.scopeHint.propose"
        : props.git
          ? "account.create.scopeHint.readGit"
          : "account.create.scopeHint.read";
  return <Trans i18nKey={key} components={CODE} />;
}

/** The shown-once state: the token and the setup lines with it filled in. */
function CreatedToken(props: {
  readonly token: CreatedApiToken;
  readonly role: UserRole;
  readonly gitHttp: boolean;
  readonly mcpOAuth?: boolean;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  // The form that had the focus is gone: start reading at the new content.
  useEffect(() => body.current?.focus(), []);
  const lines = setupLines({
    origin: window.location.origin,
    token: props.token.token,
    scopes: props.token.scopes,
    role: props.role,
    gitHttp: props.gitHttp,
  });
  const { git } = lines;

  return (
    <>
      <div className="flex items-center gap-3 border-border border-b px-[18px] py-3.5">
        <DialogTitle className="flex-1">{t("account.created.title")}</DialogTitle>
        <Button
          size="icon"
          className="size-9"
          aria-label={t("account.created.close")}
          onClick={props.onDone}
        >
          <XIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
        </Button>
      </div>
      <div ref={body} tabIndex={-1} className="flex flex-col gap-4 px-[18px] py-4 outline-none">
        <DialogNote>
          <Trans
            i18nKey="account.created.once"
            components={{ b: <b className="font-semibold" /> }}
          />
        </DialogNote>
        <CopyRow text={props.token.token} name={t("account.created.token")} />

        <SetupBlock label={t("account.created.claudeCode")}>
          <CopyRow text={lines.claudeCode} name={t("account.created.claudeCode")} />
        </SetupBlock>

        <SetupBlock label={t("account.created.otherClients")}>
          <CopyRow
            prefix={t("account.created.url")}
            text={lines.mcpUrl}
            name={t("account.created.url")}
          />
          <CopyRow
            prefix={t("account.created.header")}
            text={lines.mcpHeader}
            name={t("account.created.header")}
          />
          <p className="text-text-3 text-xs">
            <Trans
              i18nKey={props.mcpOAuth === true ? "account.created.oauth" : "account.created.bridge"}
              components={CODE}
            />
          </p>
        </SetupBlock>

        {git !== undefined && (
          <SetupBlock label={t("account.created.git")}>
            <CopyRow text={git.clone} name={t("account.created.git")} />
            <p className="text-text-3 text-xs">{t("account.created.gitCredentials")}</p>
            {git.propose !== undefined && (
              <p className="text-text-3 text-xs">
                {t("account.created.gitPropose")} <code className="font-mono">{git.propose}</code>
              </p>
            )}
            {git.commit !== undefined && (
              <p className="text-text-3 text-xs">
                {t("account.created.gitCommit")} <code className="font-mono">{git.commit[0]}</code>{" "}
                {t("account.created.or")} <code className="font-mono">{git.commit[1]}</code>
              </p>
            )}
          </SetupBlock>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
        <Button variant="primary" onClick={props.onDone}>
          {t("account.created.done")}
        </Button>
      </div>
    </>
  );
}

function SetupBlock(props: { readonly label: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="m-0">
        <Label>{props.label}</Label>
      </h3>
      {props.children}
    </section>
  );
}

/** One value to copy: an optional word before it ("URL"), the code block and "Kopieren". */
function CopyRow(props: {
  readonly text: string;
  readonly name: string;
  readonly prefix?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {props.prefix !== undefined && (
        <span className="w-14 shrink-0 text-[13px] text-text-2">{props.prefix}</span>
      )}
      <CodeBlock>{props.text}</CodeBlock>
      <CopyButton text={props.text} name={props.name} />
    </div>
  );
}
