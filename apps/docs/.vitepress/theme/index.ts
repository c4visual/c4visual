import DefaultTheme from "vitepress/theme-without-fonts";
// IBM Plex from the repository's Plex packages (ADR-0019) and the app's colour tokens, light and dark.
import "@c4visual/diagram-ui/theme/fonts.css";
import "@c4visual/diagram-ui/theme/tokens.css";
import "./c4v.css";

export default DefaultTheme;
