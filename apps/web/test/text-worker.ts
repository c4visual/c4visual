// The workers that read a text, whose files are there only while `loads`, as in a page that was open while the app was
// upgraded. For tests of the writing page: `vi.stubGlobal("Worker", TextWorker)`.
import { readMarkdown } from "../src/features/documents/markdown-tree";
import { settledText } from "../src/features/documents/write-markdown";

export class TextWorker extends EventTarget {
  static loads = false;
  /** Whether the file is there for the next ones, before `loads` counts again. */
  static next: boolean[] = [];
  /** While it is there, the files are on their way until `arrive`. */
  static waiting: (() => void)[] | undefined;
  static arrive() {
    const all = TextWorker.waiting ?? [];
    TextWorker.waiting = undefined;
    for (const start of all) start();
  }
  static reset() {
    TextWorker.loads = false;
    TextWorker.next = [];
    TextWorker.waiting = undefined;
  }
  private readonly settles: boolean;
  constructor(url: URL) {
    super();
    this.settles = url.pathname.includes("settle.worker");
    const start = () => {
      const there = TextWorker.next.shift() ?? TextWorker.loads;
      const event = there ? new MessageEvent("message", { data: "ready" }) : new Event("error");
      queueMicrotask(() => this.dispatchEvent(event));
    };
    if (TextWorker.waiting === undefined) start();
    else TextWorker.waiting.push(start);
  }
  postMessage(text: string) {
    const data = this.settles ? settledText(text) : { tree: readMarkdown(text) };
    queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
  }
  terminate() {}
}
