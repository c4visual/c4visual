// saxen ships no types; this declares the part the spreadsheet reader uses (saxen 11, MIT).
declare module "saxen" {
  export type AttrGetter = () => Record<string, string> | false;

  export class Parser {
    constructor(options?: { proxy?: false });
    /** Namespace mode: element names of these URIs get the given prefixes. */
    ns(map?: Record<string, string>): this;
    on(
      event: "openTag",
      handler: (name: string, attrs: AttrGetter, decode: unknown, selfClosing: boolean) => void,
    ): this;
    on(event: "closeTag", handler: (name: string) => void): this;
    on(event: "text", handler: (value: string) => void): this;
    on(event: "cdata", handler: (value: string) => void): this;
    on(event: "error" | "warn", handler: (error: Error) => void): this;
    /** Parses a whole document; returns the error that the `error` handler did not throw. */
    parse(xml: string): Error | null;
  }
}
