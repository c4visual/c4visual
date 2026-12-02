/**
 * The preview webview's script, a browser bundle (`dist/webview/main.js`) that the page loads
 * under its CSP (`src/preview-html.ts`): the C4visual look (`main.css`) and the preview
 * (`startPreview`) on VS Code's webview API.
 */
import "./main.css";
import { startPreview, type WebviewApi } from "./start-preview";

declare function acquireVsCodeApi(): WebviewApi;

const container = document.getElementById("root");
if (container !== null) startPreview(container, acquireVsCodeApi());
