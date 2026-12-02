// Stylesheets are imported for their side effect and bundled by Vite. Referenced from
// bpmn-view.tsx so every package that compiles this source with its own tsc sees it (TS2882).
declare module "*.css";
