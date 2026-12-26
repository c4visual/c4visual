// One grammar parser per thread. Building Langium's parser for the C4visual grammar
// (`createLangiumParser`: Chevrotain records every rule, then computes the lookahead) costs about
// 20 ms warm and 50 ms cold, and the lexer another 5 to 15 ms; every fresh set of services paid
// both, so every `linkWorkspace` call did. Every set of services now parses with the one parser
// and lexer built here, once per module instance: per process in Node, per browser worker.
//
// What makes this safe (Langium 4.4, `langium-parser.js`):
// - `LangiumParser.parse` is synchronous, so no other parse runs in the same thread meanwhile.
// - Besides the grammar, the parser keeps services that hold no workspace state (the lexer, the
//   value converter, the AST reflection, the error message provider) and one that does: the
//   linker. Each reference the parser creates is built by `Linker.buildReference` and resolves
//   through that linker later (its scope provider, index and documents). The parser's linker
//   here is a `ParseLinker` that hands each reference to the linker of the services that asked
//   for the parse, so references resolve in their own workspace exactly as before.
// - The parser's state between parses is reset by the next parse; this one also parses an empty
//   text right after every parse, so it keeps no hold on the last document (its CST and AST).
// - If a parse throws, the parser is dropped and the next parse builds a new one. The lexer and
//   the error message provider stay: every set of services keeps the ones it was given, and
//   `syntaxDiagnostics` reads the expected tokens from that set's provider.
// - A parse that runs out of stack (a `RangeError`) does not throw: the file reads as an
//   empty one with one lexer error (its message `UNREADABLE_FILE`), which `syntaxDiagnostics` reports as
//   C4V-SYN-006. Nested blocks cannot cause it any more (the lexer ends the tokens at
//   `MAX_BLOCK_DEPTH`, `lexer.ts`), nor a long string literal (the lexer scans it,
//   `stringLiteral`); the guard stays for whatever else a runtime cannot parse.
// Check this against `LangiumParser` on a Langium upgrade; `test/shared-parser.test.ts` covers it.

import {
  type AstNode,
  type CstNode,
  createDefaultCoreModule,
  createDefaultSharedCoreModule,
  DefaultLinker,
  EmptyFileSystem,
  inject,
  type LangiumCoreServices,
  type LangiumParser,
  type Lexer,
  type Linker,
  type MultiReference,
  type ParseResult,
  type ParserOptions,
  type Reference,
} from "langium";
import { UNREADABLE_FILE } from "./diagnostic.js";
import { C4visualGeneratedModule, C4visualGeneratedSharedModule } from "./generated/module.js";
import { C4visualLexer, C4visualTokenBuilder } from "./lexer.js";
import { C4visualParserErrorMessageProvider } from "./syntax-errors.js";
import { C4visualValueConverter } from "./value-converter.js";

/**
 * The linker of the shared parser: builds each reference with the linker of the services whose
 * parse is running, so the reference resolves in their workspace.
 */
class ParseLinker extends DefaultLinker {
  #target: Linker | undefined;

  /** Runs `parse` with `linker` building its references. Parses do not nest. */
  run<T>(linker: Linker, parse: () => T): T {
    if (this.#target !== undefined)
      throw new Error("The shared C4visual parser is already parsing.");
    this.#target = linker;
    try {
      return parse();
    } finally {
      this.#target = undefined;
    }
  }

  override buildReference(
    node: AstNode,
    property: string,
    refNode: CstNode | undefined,
    refText: string,
  ): Reference {
    return this.#current().buildReference(node, property, refNode, refText);
  }

  override buildMultiReference(
    node: AstNode,
    property: string,
    refNode: CstNode | undefined,
    refText: string,
  ): MultiReference {
    return this.#current().buildMultiReference(node, property, refNode, refText);
  }

  #current(): Linker {
    if (this.#target === undefined) throw new Error("The shared C4visual parser is not parsing.");
    return this.#target;
  }
}

/** The grammar-dependent services every set of C4visual services shares in this thread. */
interface GrammarServices {
  readonly parser: LangiumParser;
  readonly lexer: Lexer;
  readonly messages: C4visualParserErrorMessageProvider;
  readonly linker: ParseLinker;
}

let grammarServices: GrammarServices | undefined;

/**
 * The lexer and error message provider of the first shared parser, kept for the thread's whole
 * life: a parser built after a throwing parse reuses them, because every set of services injected
 * before still holds them (and a new lexer would register its token types again).
 */
let kept: Pick<GrammarServices, "lexer" | "messages"> | undefined;

/** The shared parser services, built on first use: core services that never hold a document. */
function sharedGrammarServices(): GrammarServices {
  if (grammarServices !== undefined) return grammarServices;
  const reused = kept;
  const shared = inject(
    createDefaultSharedCoreModule(EmptyFileSystem),
    C4visualGeneratedSharedModule,
  );
  const services: LangiumCoreServices = inject(
    createDefaultCoreModule({ shared }),
    C4visualGeneratedModule,
    {
      parser: {
        ParserErrorMessageProvider: (core) =>
          reused?.messages ?? new C4visualParserErrorMessageProvider(core.Grammar),
        ValueConverter: () => new C4visualValueConverter(),
        TokenBuilder: () => new C4visualTokenBuilder(),
        Lexer: (core) => reused?.lexer ?? new C4visualLexer(core),
      },
      references: { Linker: (core) => new ParseLinker(core) },
    },
  );
  kept ??= {
    lexer: services.parser.Lexer,
    messages: services.parser.ParserErrorMessageProvider as C4visualParserErrorMessageProvider,
  };
  grammarServices = {
    parser: services.parser.LangiumParser,
    ...kept,
    linker: services.references.Linker as ParseLinker,
  };
  return grammarServices;
}

/**
 * A parse that ran out of stack: V8 and JavaScriptCore throw a `RangeError` ("Maximum call stack
 * size exceeded", also from the regular expression engine), SpiderMonkey an `InternalError`
 * ("too much recursion").
 */
function isOutOfStack(error: unknown): boolean {
  return error instanceof RangeError || (error instanceof Error && error.name === "InternalError");
}

/** The lexer of the C4visual grammar, shared by every set of services in this thread. */
export function sharedLexer(): Lexer {
  return sharedGrammarServices().lexer;
}

/**
 * The parser error message provider of the shared parser: `syntaxDiagnostics` reads the expected
 * tokens it remembered while parsing (per error of each parse, so parses do not mix).
 */
export function sharedParserErrorMessageProvider(): C4visualParserErrorMessageProvider {
  return sharedGrammarServices().messages;
}

/**
 * A `LangiumParser` service for one set of services: parses with the shared parser, and `linker`
 * (that set's linker) builds the references. Everything else reads the shared parser.
 */
export function sharedLangiumParser(linker: Linker): LangiumParser {
  const parse = <T extends AstNode = AstNode>(
    input: string,
    options?: ParserOptions,
  ): ParseResult<T> => {
    const grammar = sharedGrammarServices();
    try {
      const result = grammar.messages.collect(() =>
        grammar.linker.run(linker, () => grammar.parser.parse<T>(input, options)),
      );
      // Let go of the document just parsed: the parser keeps its CST until the next parse.
      grammar.linker.run(linker, () => grammar.parser.parse(""));
      return result;
    } catch (error) {
      // A throwing parse can leave the parser's stacks half-filled: build a new one next time
      // (with the same lexer and error message provider).
      if (grammarServices === grammar) grammarServices = undefined;
      if (!isOutOfStack(error)) throw error;
      // The file is too large for this runtime's stack: an empty file with one error.
      const fresh = sharedGrammarServices();
      const empty = fresh.linker.run(linker, () => fresh.parser.parse<T>("", options));
      const unreadable = { offset: 0, line: 1, column: 1, length: 0, message: UNREADABLE_FILE };
      return { ...empty, lexerErrors: [unreadable] };
    }
  };
  return new Proxy(sharedGrammarServices().parser, {
    get: (target, property) => (property === "parse" ? parse : Reflect.get(target, property)),
  });
}
