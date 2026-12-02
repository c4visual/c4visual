// A fake of the browser's `BroadcastChannel`s between tabs: channels of one name hear each
// other's messages, never their own, on a later task (`setTimeout`, as a channel delivers), and a
// closed channel neither posts nor hears. One hub is one browser; each `channelDraftSignal` on it
// is one tab.
import type { DraftChannel } from "../src/lib/drafts";

interface FakeChannel extends DraftChannel {
  readonly name: string;
  readonly deliver: (message: unknown) => void;
}

export interface FakeChannels {
  /** Opens a channel named `name`: what `channelDraftSignal` gets. */
  readonly open: (name: string) => DraftChannel;
  /** The names of the channels open now, sorted. */
  readonly openNames: () => string[];
  /** Every message posted, with its channel's name. */
  readonly posted: { readonly name: string; readonly message: unknown }[];
}

export function fakeChannels(): FakeChannels {
  const open = new Set<FakeChannel>();
  const posted: { readonly name: string; readonly message: unknown }[] = [];
  return {
    open(name) {
      const listeners = new Set<() => void>();
      let closed = false;
      const channel: FakeChannel = {
        name,
        postMessage(message) {
          if (closed) throw new Error("InvalidStateError");
          posted.push({ name, message: structuredClone(message) });
          for (const other of open) {
            if (other === channel || other.name !== name) continue;
            const copy = structuredClone(message);
            setTimeout(() => other.deliver(copy), 0);
          }
        },
        addEventListener(_type, listener) {
          listeners.add(listener);
        },
        removeEventListener(_type, listener) {
          listeners.delete(listener);
        },
        close() {
          closed = true;
          open.delete(channel);
        },
        deliver() {
          if (closed) return;
          for (const listener of [...listeners]) listener();
        },
      };
      open.add(channel);
      return channel;
    },
    openNames: () => [...open].map((channel) => channel.name).sort(),
    posted,
  };
}
