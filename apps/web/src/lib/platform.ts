/**
 * The platform check: on Apple platforms the command key takes the place of Ctrl. It
 * lives in `@c4visual/diagram-ui` (`src/shared/platform.ts`), whose diagrams name the zoom key
 * with it; the app's shortcuts read the same answer from here.
 */
export {
  browserIsApple,
  isApplePlatform,
  type PlatformSource,
} from "@c4visual/diagram-ui/platform";
