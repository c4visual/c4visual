/**
 * `Object.groupBy` for Node 20, the Node of the language server on a remote host (SSH, WSL, Dev
 * Container) of VS Code 1.91 to 1.100: chevrotain, Langium's parser, calls it when the server
 * initializes. It is the one built-in the bundled server uses that Node 20 lacks
 * (`test/bundles.test.ts` runs the bundles without the newer ones); drop this file once
 * `engines.vscode` is at 1.101 or later, whose remote server runs Node 22.
 */
type GroupBy = (
  items: Iterable<unknown>,
  keyOf: (item: unknown, index: number) => PropertyKey,
) => Partial<Record<PropertyKey, unknown[]>>;

const groupBy: GroupBy = (items, keyOf) => {
  const groups: Partial<Record<PropertyKey, unknown[]>> = Object.create(null);
  let index = 0;
  for (const item of items) {
    const key = keyOf(item, index++);
    const group = groups[key];
    if (group === undefined) groups[key] = [item];
    else group.push(item);
  }
  return groups;
};

(Object as ObjectConstructor & { groupBy?: GroupBy }).groupBy ??= groupBy;

export {};
