import { REFUSAL_REASONS } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { uploadProblem } from "../src/features/upload/errors";
import {
  classifySelection,
  duplicatePath,
  NotUtf8Error,
  normalizeFolder,
  plannedFiles,
  readUploadRequest,
  toBase64,
  UPLOAD_ACCEPT,
} from "../src/features/upload/files";
import {
  canProposeUpload,
  isProposalTitle,
  proposeUploadRequest,
  uploadMode,
} from "../src/features/upload/propose";
import { canUpload } from "../src/features/upload/upload-provider";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";

const file = (name: string, content = "x") => new File([content], name);

describe("picked files", () => {
  test("one zip, single files, or a mix that is refused", () => {
    expect(classifySelection([])).toEqual({ kind: "none" });
    const zip = file("Workspace.ZIP");
    expect(classifySelection([zip])).toEqual({ kind: "zip", file: zip });
    const files = [file("a.c4v"), file("b.bpmn")];
    expect(classifySelection(files)).toEqual({ kind: "files", files });
    expect(classifySelection([zip, file("a.c4v")])).toEqual({ kind: "mixed" });
    expect(classifySelection([zip, file("b.zip")])).toEqual({ kind: "mixed" });
  });

  test("the folder is normalized; unsafe folders are refused", () => {
    expect(normalizeFolder("  departments/vertrieb/ ")).toBe("departments/vertrieb");
    expect(normalizeFolder("\\departments\\einkauf\\")).toBe("departments/einkauf");
    expect(normalizeFolder("/")).toBe("");
    expect(normalizeFolder("")).toBe("");
    expect(normalizeFolder("../catalog")).toBeUndefined();
    expect(normalizeFolder("departments//x")).toBeUndefined();
    expect(normalizeFolder("C:/workspace")).toBeUndefined();
  });

  test("planned paths say whether the server will take them", () => {
    expect(plannedFiles([file("vertrieb.c4v"), file("notes.txt")], "departments/vertrieb")).toEqual(
      [
        { path: "departments/vertrieb/vertrieb.c4v", inWorkspace: true },
        { path: "departments/vertrieb/notes.txt", inWorkspace: false },
      ],
    );
    expect(plannedFiles([file("vertrieb.c4v")], "")).toEqual([
      { path: "vertrieb.c4v", inWorkspace: false },
    ]);
    // The text of a document counts below the catalog and a department only.
    expect(UPLOAD_ACCEPT.split(",")).toContain(".md");
    expect(plannedFiles([file("bestellen.md")], "departments/einkauf")).toEqual([
      { path: "departments/einkauf/bestellen.md", inWorkspace: true },
    ]);
    expect(plannedFiles([file("README.md")], "")).toEqual([
      { path: "README.md", inWorkspace: false },
    ]);
    expect(duplicatePath(["a", "b", "a"])).toBe("a");
    expect(duplicatePath(["a", "b"])).toBeUndefined();
  });

  test("the stage body: text files by path, a zip as base64", async () => {
    const selection = classifySelection([file("vertrieb.c4v", "department vertrieb {}")]);
    expect(await readUploadRequest(selection, "departments/vertrieb")).toEqual({
      kind: "files",
      files: [{ path: "departments/vertrieb/vertrieb.c4v", content: "department vertrieb {}" }],
    });
    const zip = new File([new Uint8Array([1, 2, 3, 250])], "w.zip");
    expect(await readUploadRequest(classifySelection([zip]), "")).toEqual({
      kind: "zip",
      data: "AQID+g==",
    });
    await expect(readUploadRequest({ kind: "mixed" }, "")).rejects.toThrow(TypeError);
  });

  test("workspace files are decoded strictly as UTF-8; a byte order mark is dropped", async () => {
    const bom = new File([new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xbc])], "a.c4v");
    expect(await readUploadRequest(classifySelection([bom]), "catalog")).toEqual({
      kind: "files",
      files: [{ path: "catalog/a.c4v", content: "aü" }],
    });
    // Windows-1252 „ü“ and UTF-16: refused, not turned into U+FFFD.
    for (const bytes of [
      [0x73, 0xfc, 0x64],
      [0xff, 0xfe, 0x61, 0x00],
    ]) {
      const picked = new File([new Uint8Array(bytes)], "b.c4v");
      const read = readUploadRequest(classifySelection([file("a.c4v"), picked]), "catalog");
      await expect(read).rejects.toBeInstanceOf(NotUtf8Error);
      await expect(read).rejects.toMatchObject({ path: "catalog/b.c4v" });
    }
    // A file outside the workspace layout is ignored by the server: no refusal for it.
    const ignored = new File([new Uint8Array([0xfc])], "notes.txt");
    const request = await readUploadRequest(classifySelection([ignored]), "catalog");
    expect(request.kind === "files" && request.files.map((entry) => entry.path)).toEqual([
      "catalog/notes.txt",
    ]);
    // The text of a document does not stop the upload either: the server leaves it out and says why.
    const document = new File([new Uint8Array([0xfc])], "notes.md");
    const beside = await readUploadRequest(classifySelection([file("a.c4v"), document]), "catalog");
    expect(beside.kind === "files" && beside.files[1]).toEqual({
      path: "catalog/notes.md",
      content: "\ud800",
    });
    expect(uploadProblem(new NotUtf8Error("catalog/b.c4v"), "main")).toEqual({
      key: "review.upload.errors.notUtf8",
      params: { ref: "main", path: "catalog/b.c4v" },
      restage: false,
    });
  });

  test("base64 of large inputs, across chunk boundaries", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 5).map((_, index) => index % 256);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    expect(toBase64(new Uint8Array())).toBe("");
  });
});

describe("canUpload and uploadMode", () => {
  test("KeyUsers and up on main and scenarios; on proposal branches IT and the author", () => {
    expect(canUpload("expert", "main")).toBe(true);
    expect(canUpload("admin", "scenario/erp-2027")).toBe(true);
    expect(canUpload("keyuser", "main")).toBe(true);
    expect(canUpload("keyuser", "proposal/42", true)).toBe(true);
    expect(canUpload("keyuser", "proposal/42")).toBe(false);
    expect(canUpload("admin", "proposal/42")).toBe(true);
    expect(canUpload("viewer", "main")).toBe(false);
    expect(canUpload(null, "main")).toBe(false);
    expect(canUpload(undefined, "main")).toBe(false);
    expect(canUpload("admin", "snapshot/ist-2026-q4")).toBe(false);
    expect(canUpload("admin", "0123456789abcdef0123456789abcdef01234567")).toBe(false);
  });

  test("Experts and admins commit on a branch, KeyUsers propose; a proposal ref appends", () => {
    expect(uploadMode("expert", "main")).toEqual({ kind: "branch", commit: true });
    expect(uploadMode("admin", "scenario/erp-2027")).toEqual({ kind: "branch", commit: true });
    expect(uploadMode("keyuser", "main")).toEqual({ kind: "branch", commit: false });
    expect(uploadMode("keyuser", "proposal/42", true)).toEqual({ kind: "proposal" });
    expect(uploadMode("expert", "proposal/messe-leads")).toEqual({ kind: "proposal" });
    expect(uploadMode("viewer", "proposal/42")).toBeUndefined();
    expect(uploadMode("viewer", "proposal/42", true)).toBeUndefined();
  });

  test("below Expert a proposal ref takes files only from its author (ADR-0023)", () => {
    // `ownProposal` is false on someone else's proposal and on every interview proposal, the
    // keyuser's own included (`useProposalAuthor`, ADR-0017).
    expect(uploadMode("keyuser", "proposal/42", false)).toBeUndefined();
    expect(uploadMode("keyuser", "proposal/42")).toBeUndefined();
    expect(uploadMode("keyuser", "proposal/42", true)).toEqual({ kind: "proposal" });
    // Experts and admins upload onto every open proposal.
    for (const role of ["expert", "admin"] as const) {
      expect(uploadMode(role, "proposal/42", false)).toEqual({ kind: "proposal" });
      expect(uploadMode(role, "proposal/42", true)).toEqual({ kind: "proposal" });
    }
    // A keyuser's own proposal changes nothing on a branch.
    expect(uploadMode("keyuser", "main", false)).toEqual({ kind: "branch", commit: false });
  });
});

describe("proposal bodies", () => {
  const fields = { title: "  Webshop  ", description: "", message: "" };

  test("a new proposal: the trimmed title, description and message only when given", () => {
    const branch = { kind: "branch", commit: false } as const;
    expect(proposeUploadRequest(branch, fields)).toEqual({ title: "Webshop" });
    expect(
      proposeUploadRequest(branch, {
        title: "Webshop",
        description: " Seit Oktober ",
        message: " m ",
      }),
    ).toEqual({ title: "Webshop", description: "Seit Oktober", message: "m" });
  });

  test("onto a proposal ref only the message: the proposal keeps its title", () => {
    expect(proposeUploadRequest({ kind: "proposal" }, fields)).toEqual({});
    expect(proposeUploadRequest({ kind: "proposal" }, { ...fields, message: "Nachtrag" })).toEqual({
      message: "Nachtrag",
    });
  });

  test("titles: 1 to 120 characters after trimming", () => {
    expect(isProposalTitle("Webshop")).toBe(true);
    expect(isProposalTitle("   ")).toBe(false);
    expect(isProposalTitle("x".repeat(120))).toBe(true);
    expect(isProposalTitle("x".repeat(121))).toBe(false);
  });

  test("a proposal needs a clean preview on a branch with a commit", () => {
    expect(canProposeUpload({ canCommit: true, baseCommit: "a".repeat(40) })).toBe(true);
    expect(canProposeUpload({ canCommit: false, baseCommit: "a".repeat(40) })).toBe(false);
    expect(canProposeUpload({ canCommit: true, baseCommit: null })).toBe(false);
  });
});

describe("uploadProblem", () => {
  const error = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
    new ApiRequestError(code, 422, code, details);

  test("maps API errors to messages; a moved ref or an expired check can be staged again", () => {
    expect(uploadProblem(error("ref_changed"), "main")).toEqual({
      key: "review.upload.errors.refChanged",
      params: { ref: "main" },
      restage: true,
    });
    expect(uploadProblem(error("upload_not_found"), "main").restage).toBe(true);
    expect(uploadProblem(error("compile_errors"), "main").key).toBe(
      "review.upload.errors.compileErrors",
    );
    expect(uploadProblem(error("ref_not_found"), "scenario/x")).toEqual({
      key: "review.upload.errors.refNotFound",
      params: { ref: "scenario/x" },
      restage: false,
    });
    expect(
      uploadProblem(error("invalid_upload", { reason: "duplicate-path", path: "a/b.c4v" }), "main"),
    ).toEqual({
      key: "review.upload.errors.duplicatePath",
      params: { ref: "main", path: "a/b.c4v" },
      restage: false,
    });
    expect(uploadProblem(error("invalid_upload", { reason: "something-new" }), "main").key).toBe(
      "review.upload.errors.failed",
    );
    expect(uploadProblem(error("payload_too_large"), "main").key).toBe(
      "review.upload.errors.tooLarge",
    );
    expect(uploadProblem(error("network_error"), "main").key).toBe("review.upload.errors.failed");
  });

  test("a proposal whose head commit is gone: the review page's text, no new check", () => {
    // `stageUpload` and `proposeUpload` onto a proposal ref after a partial restore.
    expect(uploadProblem(error("proposal_head_missing"), "proposal/4")).toEqual({
      key: "proposals.review.headMissingRestore",
      params: {},
      restage: false,
    });
  });

  test("maps the refusals of a proposal", () => {
    expect(uploadProblem(error("forbidden", { reason: "department" }), "main").key).toBe(
      "review.upload.errors.outsideScope",
    );
    expect(uploadProblem(error("forbidden", { reason: "role" }), "main").key).toBe(
      "review.upload.errors.forbiddenRole",
    );
    expect(uploadProblem(error("forbidden", { reason: "role" }), "proposal/4").key).toBe(
      "review.upload.errors.forbiddenProposalRole",
    );
    // An interview proposal takes files from IT only (ADR-0017).
    expect(
      uploadProblem(error("forbidden", { reason: "role" }), "proposal/4", {
        interviewProposal: true,
      }),
    ).toEqual({
      key: "review.upload.errors.forbiddenInterviewProposal",
      params: {},
      restage: false,
    });
    expect(
      uploadProblem(error("forbidden", { reason: "department" }), "proposal/4", {
        interviewProposal: true,
      }).key,
    ).toBe("review.upload.errors.outsideScope");
    expect(uploadProblem(error("proposal_changed"), "proposal/4")).toEqual({
      key: "review.upload.errors.proposalChanged",
      params: { ref: "proposal/4" },
      restage: true,
    });
    expect(uploadProblem(error("proposal_not_open"), "proposal/4").restage).toBe(false);
    expect(uploadProblem(error("proposal_not_found"), "proposal/x").key).toBe(
      "review.upload.errors.proposalNotFound",
    );
    expect(
      uploadProblem(error("invalid_changes", { reason: "base-not-on-target" }), "main"),
    ).toEqual({ key: "review.upload.errors.refChanged", params: { ref: "main" }, restage: true });
    expect(uploadProblem(error("invalid_changes", { reason: "no-changes" }), "main").key).toBe(
      "review.upload.errors.noChanges",
    );
    expect(uploadProblem(error("invalid_changes", { reason: "unsafe-path" }), "main").key).toBe(
      "review.upload.errors.failed",
    );
    // A case twin the commit of the staged files meets names its path, as the check does.
    expect(
      uploadProblem(
        error("invalid_changes", { reason: "unsafe-path", path: "catalog/Systems.c4v" }),
        "main",
      ),
    ).toEqual({
      key: "review.upload.errors.unsafePath",
      params: { ref: "main", path: "catalog/Systems.c4v" },
      restage: false,
    });
    expect(
      uploadProblem(
        error("invalid_changes", { reason: "not-unicode", path: "catalog/a.c4v" }),
        "main",
      ),
    ).toEqual({
      key: "review.upload.errors.notUtf8",
      params: { ref: "main", path: "catalog/a.c4v" },
      restage: false,
    });
  });

  test("compile_errors carries the errors the upload introduces", () => {
    const introduced = [{ code: "C4V-REF-001", severity: "error", params: {} }];
    expect(uploadProblem(error("compile_errors", { introduced }), "main")).toEqual({
      key: "review.upload.errors.compileErrors",
      params: {},
      restage: false,
      introduced,
    });
    // Details that break the contract name no error.
    expect(uploadProblem(error("compile_errors"), "main").introduced).toEqual([]);
  });

  // Every reason `authorizeChange` gives (ADR-0021) has its own text in both languages.
  describe("a 403 forbidden names its reason", () => {
    const forbidden = (details?: unknown) => new ApiRequestError("forbidden", 403, "x", details);
    const text = (locale: "de" | "en", problem: ReturnType<typeof uploadProblem>) => {
      const i18n = createI18n(locale);
      const scope = problem.scope === undefined ? {} : { scope: i18n.t(`scope.${problem.scope}`) };
      return i18n.t(problem.key, { ...problem.params, ...scope });
    };
    const cases: readonly [string, unknown, string, string, string][] = [
      [
        "role",
        { reason: "role" },
        "main",
        "Ihre Rolle erlaubt diesen Upload nach main nicht.",
        "Your role does not allow this upload to main.",
      ],
      [
        "role, onto a proposal",
        { reason: "role" },
        "proposal/4",
        "Dateien zu proposal/4 fügen nur die Autorin oder der Autor des Vorschlags und die IT hinzu.",
        "Only the proposal's author and IT add files to proposal/4.",
      ],
      [
        "department",
        { reason: "department" },
        "main",
        "Einige Dateien liegen außerhalb Ihrer Bereiche. Als Key-User senden Sie nur Dateien Ihrer Abteilungen (departments/…).",
        "Some files lie outside your areas. As a key user you send only files of your departments (departments/…).",
      ],
      [
        "token-scope, a read-only token",
        { reason: "token-scope", scope: "commit" },
        "main",
        "Ihrem API-Token fehlt dafür die Berechtigung „Ändern“.",
        "Your API token lacks the permission “Commit” for this.",
      ],
      [
        "a missing scope from the access hook",
        { scope: "propose" },
        "scenario/erp-2027",
        "Ihrem API-Token fehlt dafür die Berechtigung „Vorschlagen“.",
        "Your API token lacks the permission “Propose” for this.",
      ],
      [
        "ref, a commit onto a proposal ref",
        { reason: "ref" },
        "proposal/4",
        "proposal/4 nimmt diesen Upload nicht an. Uploads gehen nach main, in ein Szenario oder als weiterer Stand in einen offenen Vorschlag.",
        "proposal/4 does not take this upload. Uploads go to main, to a scenario or, as one more version, to an open proposal.",
      ],
      [
        "path",
        { reason: "path" },
        "main",
        "Ein Pfad des Uploads liegt außerhalb des Workspace.",
        "A path of the upload lies outside the workspace.",
      ],
      [
        "transport",
        { reason: "transport" },
        "main",
        "Über diesen Zugang ist der Upload nicht erlaubt.",
        "The upload is not allowed over this access.",
      ],
      [
        "no reason (the route's role)",
        undefined,
        "main",
        "Sie dürfen in main nicht hochladen.",
        "You may not upload to main.",
      ],
      [
        "an unknown reason",
        { reason: "something-new" },
        "main",
        "Sie dürfen in main nicht hochladen.",
        "You may not upload to main.",
      ],
    ];
    test.each(cases)("%s", (_name, details, ref, de, en) => {
      const problem = uploadProblem(forbidden(details), ref);
      expect(problem.restage).toBe(false);
      expect(text("de", problem)).toBe(de);
      expect(text("en", problem)).toBe(en);
    });

    test("every reason of the contract has a text of its own", () => {
      const keys = REFUSAL_REASONS.map(
        (reason) => uploadProblem(forbidden({ reason }), "main").key,
      );
      expect(new Set(keys).size).toBe(REFUSAL_REASONS.length);
      expect(keys).not.toContain("review.upload.errors.forbidden");
    });
  });

  test("anything that is not an API error comes from reading the files", () => {
    expect(uploadProblem(new DOMException("NotReadableError"), "main").key).toBe(
      "review.upload.errors.readFailed",
    );
  });
});
