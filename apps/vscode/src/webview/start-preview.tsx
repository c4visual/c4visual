/**
 * The webview's side of the message protocol (`preview-messages.ts`): renders `PreviewApp` into
 * the page's `#root` with the texts of `@c4visual/i18n` in the page's language (`<html lang>`),
 * re-renders on every `state` message, toggles the `dark` class of the design tokens on `<html>`
 * on every `theme` message, and posts `ready` once, `togglePin` for "Anheften" and `toggleGroup`
 * for a group's chevron. Messages of any other shape are ignored. `main.tsx` passes VS Code's
 * webview API; tests pass a stand-in.
 */
import { isLocale, type Locale, namespaces, resources } from "@c4visual/i18n";
import i18next, { type i18n, type Resource } from "i18next";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { isHostMessage, type PreviewState, type WebviewMessage } from "../preview-messages";
import { PreviewApp } from "./preview-app";

/** What the page needs of `acquireVsCodeApi()`. */
export interface WebviewApi {
  postMessage(message: WebviewMessage): void;
}

/** A synchronously initialised i18next instance in `locale`, never registered globally. */
export function previewI18n(locale: Locale): i18n {
  const instance = i18next.createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: false,
    ns: [...namespaces],
    defaultNS: "ui",
    resources: { [locale]: resources[locale] } as unknown as Resource,
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return instance;
}

/** Starts the preview in `container`; returns a function that stops it (for tests). */
export function startPreview(container: HTMLElement, api: WebviewApi): () => void {
  const document = container.ownerDocument;
  const window = document.defaultView;
  if (window === null) throw new Error("the preview needs a window");
  const lang = document.documentElement.lang;
  const i18n = previewI18n(isLocale(lang) ? lang : "en");
  const root = createRoot(container);
  const onTogglePin = () => api.postMessage({ type: "togglePin" });
  const onToggleGroup = (key: string, group: string) =>
    api.postMessage({ type: "toggleGroup", key, group });
  const render = (state: PreviewState) => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <PreviewApp state={state} onTogglePin={onTogglePin} onToggleGroup={onToggleGroup} />
      </I18nextProvider>,
    );
  };
  const onMessage = (event: MessageEvent) => {
    const message: unknown = event.data;
    if (!isHostMessage(message)) return;
    if (message.type === "theme") document.documentElement.classList.toggle("dark", message.dark);
    else render(message.state);
  };
  window.addEventListener("message", onMessage);
  render({ pinned: false });
  api.postMessage({ type: "ready" });
  return () => {
    window.removeEventListener("message", onMessage);
    root.unmount();
  };
}
