import { useData } from "vitepress";
import DefaultTheme from "vitepress/theme-without-fonts";
import { h } from "vue";
// IBM Plex from the repository's Plex packages (ADR-0019) and the app's colour tokens, light and dark.
import "@c4visual/diagram-ui/theme/fonts.css";
import "@c4visual/diagram-ui/theme/tokens.css";
import "./c4v.css";

/** The public site says that it describes the version in development (`development-note.ts`); the help in the app has no note. */
function DevelopmentNote() {
  const note = useData().theme.value.developmentNote;
  return note === undefined ? undefined : h("p", { class: "c4v-development-note" }, note);
}

export default {
  extends: DefaultTheme,
  Layout: () =>
    h(DefaultTheme.Layout, null, {
      "doc-before": () => h(DevelopmentNote),
      "page-top": () => h(DevelopmentNote),
    }),
};
