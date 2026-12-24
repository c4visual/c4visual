// Preloaded (`node -r`) before a bundle: removes the built-ins that Node 20 (V8 11.3) lacks and the
// tests' newer Node has, so a bundled dependency that calls one fails here as it would on a remote
// host of VS Code 1.91 to 1.100. It stands in for Node 20; it is not Node 20.
const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
const newer = [
  [Object, ["groupBy"]],
  [Map, ["groupBy"]],
  [Map.prototype, ["getOrInsert", "getOrInsertComputed"]],
  [WeakMap.prototype, ["getOrInsert", "getOrInsertComputed"]],
  [Promise, ["withResolvers", "try"]],
  [Array, ["fromAsync"]],
  [RegExp, ["escape"]],
  [Error, ["isError"]],
  [Math, ["f16round", "sumPrecise"]],
  [Uint8Array, ["fromBase64", "fromHex"]],
  [Uint8Array.prototype, ["toBase64", "toHex", "setFromBase64", "setFromHex"]],
  [ArrayBuffer.prototype, ["transfer", "transferToFixedLength", "detached"]],
  [
    Set.prototype,
    [
      "union",
      "intersection",
      "difference",
      "symmetricDifference",
      "isSubsetOf",
      "isSupersetOf",
      "isDisjointFrom",
    ],
  ],
  [
    iterator,
    [
      "map",
      "filter",
      "take",
      "drop",
      "flatMap",
      "reduce",
      "toArray",
      "forEach",
      "some",
      "every",
      "find",
    ],
  ],
  [globalThis, ["Iterator", "Float16Array", "WebSocket", "navigator"]],
  [process, ["getBuiltinModule"]],
];
for (const [target, names] of newer) for (const name of names) delete target[name];
if (Object.groupBy !== undefined) throw new Error("Object.groupBy is still there");
