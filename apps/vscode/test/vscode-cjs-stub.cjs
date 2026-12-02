// `vscode` for the language client's own CommonJS modules, which Node's `require` loads past
// Vitest's alias (test/language-client-minimatch.test.ts maps it with a resolve hook): the parts
// its glob matching reads. `Uri` is vscode-uri, as in test/vscode-stub.ts.
const { URI } = require("vscode-uri");

exports.Uri = URI;
exports.FileType = { File: 1, Directory: 2 };
exports.workspace = { onDidCreateFiles: () => ({ dispose() {} }) };
