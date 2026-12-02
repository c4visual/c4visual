import {
  createDefaultCoreModule,
  createDefaultSharedCoreModule,
  type DefaultSharedCoreModuleContext,
  EmptyFileSystem,
  inject,
  type LangiumCoreServices,
  type LangiumSharedCoreServices,
  type Module,
  type PartialLangiumCoreServices,
} from "langium";
import { C4visualGeneratedModule, C4visualGeneratedSharedModule } from "./generated/module.js";
import { C4visualSharedModule } from "./incremental-build.js";
import { C4visualScopeComputation } from "./scope-computation.js";
import { C4visualScopeProvider } from "./scope-provider.js";
import {
  sharedLangiumParser,
  sharedLexer,
  sharedParserErrorMessageProvider,
} from "./shared-parser.js";
import type { C4visualParserErrorMessageProvider } from "./syntax-errors.js";
import { C4visualValueConverter } from "./value-converter.js";

/** Services that replace Langium defaults with a more specific type. */
export interface C4visualAddedServices {
  readonly parser: {
    readonly ParserErrorMessageProvider: C4visualParserErrorMessageProvider;
  };
  readonly references: {
    readonly ScopeProvider: C4visualScopeProvider;
  };
}

export type C4visualServices = LangiumCoreServices & C4visualAddedServices;

export const C4visualModule: Module<
  C4visualServices,
  PartialLangiumCoreServices & C4visualAddedServices
> = {
  // One parser and lexer per thread, shared by every set of services (`shared-parser.ts`).
  parser: {
    LangiumParser: (services) => sharedLangiumParser(services.references.Linker),
    Lexer: () => sharedLexer(),
    ParserErrorMessageProvider: () => sharedParserErrorMessageProvider(),
    ValueConverter: () => new C4visualValueConverter(),
  },
  references: {
    ScopeComputation: (services) => new C4visualScopeComputation(services),
    ScopeProvider: (services) => new C4visualScopeProvider(services),
  },
};

/**
 * Creates the language services. Core services only (no LSP), so they run unchanged in browser
 * workers, the server, the CLI and VS Code. The default `EmptyFileSystem` keeps them free of IO;
 * apps that load files from disk pass a file-system context instead. The shared services include
 * `C4visualSharedModule`, so incremental updates relink what a change affects. Every set of
 * services parses with the one grammar parser and lexer of this thread (`shared-parser.ts`), so a
 * new set costs no parser build; its documents, index and linker stay its own.
 */
export function createC4visualServices(context: DefaultSharedCoreModuleContext = EmptyFileSystem): {
  readonly shared: LangiumSharedCoreServices;
  readonly C4visual: C4visualServices;
} {
  const shared = inject(
    createDefaultSharedCoreModule(context),
    C4visualGeneratedSharedModule,
    C4visualSharedModule,
  );
  const C4visual = inject(
    createDefaultCoreModule({ shared }),
    C4visualGeneratedModule,
    C4visualModule,
  );
  shared.ServiceRegistry.register(C4visual);
  return { shared, C4visual };
}
