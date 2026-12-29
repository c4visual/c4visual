# The search model (#665, ADR-0053 §10 and §11)

`src/meaning/`: `loop.ts` asks the server for texts and brings back their numbers, `model.ts` is the process seen from outside, `model-process.ts` is that process
(`model.mjs`). The other side is [the server's search](../../server/notes/knowledge-search.md).

**One request that waits** (`POST …/texts/next`) brings the numbers of the last texts and takes the next ones: a question at once, otherwise the next passages, as many as make one of full length together, so that a question that comes meanwhile does not wait long. It keeps nothing. Whatever is
lost on the way, the server gives out again. No text and no error message about one is ever logged, because it may be a question somebody asks.

**The process** has an empty environment but for `ORT_DISABLE_TELEMETRY=1`, reads its own files only, and has the network and signals taken away like a reader. `--allow-addons`
is needed for the library, and Node's permission switch does not bind native code. So it gets texts and nothing else. **Without that variable the library sends usage data to Microsoft;**
`scripts/search-model-smoke.mjs` records what the container tries to reach, and that the same library without it does try.

**Memory:** 0.8 GB. It starts with the first text, ends after ten idle minutes, and before a file is read (`Room`): both together do not fit into 2 GB. A single page of a wiki does, with 384 MB at most. Below 1.5 GB it never starts
and the server is told `memory`. When memory runs out, the kernel takes this process and not the program.

**How a text becomes numbers,** as the model's card says: a question with `query: ` in front, a passage as it is; the first 512 tokens; of what comes out for the first token the first 256
numbers, brought to the length 1, times 254, as whole numbers in one byte each. The nearness of two texts is the product of their numbers divided by 254². One text at a time: several together would
change each other's numbers. Whoever changes any of this changes `SEARCH_MODEL` in the server, too, so that all is computed anew.

**The model** is no file of this repository. The Dockerfile takes it from the release `search-model-1` by checksum, into a layer that stays the same from version to version. Outside Docker there is none, so
the loop logs once that it does not work, and the search goes by words.

**When something fails:** the loop goes on asking with `busy` or `broken`, so that an admin sees why, and gets no text then. A batch that fails is tried text by text, and a text that fails alone while the model does another
one comes back as zeros: otherwise the server would give it out for ever. Lines end with `\n` only for us; `readline` also ends them at U+2028 and U+2029, so these two are escaped.
