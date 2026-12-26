/** Reads and writes company workspaces: plain folders and the bare git repository. */

export { GitCommandError, WorkspaceError, type WorkspaceErrorCode } from "./errors";
export {
  type ContentId,
  comparePaths,
  type DocumentDescription,
  type FileSet,
  isDocumentFile,
  isWorkspaceFile,
  toFileSet,
  toStoredText,
  WORKSPACE_CONFIG_FILE,
  type WorkspaceDocument,
} from "./file-set";
export { FolderWorkspace, type FolderWorkspaceOptions } from "./folder-workspace";
export {
  type FolderOptions,
  GitWorkspace,
  type GitWorkspaceOptions,
  type InitOptions,
  type OpenedFolder,
  type OpenOptions,
} from "./git/git-workspace";
export {
  checkMirrorProxy,
  checkMirrorUrl,
  DEFAULT_MIRROR_USERNAME,
  MIRROR_PUSH_TIMEOUT_MS,
  MIRROR_REFSPECS,
  type MirroredRef,
  type MirrorPushRequest,
  type MirrorPushResult,
  mirrorSecrets,
  sanitizeMirrorText,
} from "./git/mirror";
export { DEFAULT_OBJECT_CACHE_BYTES } from "./git/object-cache";
export type { QuarantineLocation, QuarantineReader } from "./git/quarantine";
export { DEMO as DEMO_REFS_PREFIX, isValidRefName } from "./git/refs";
export {
  type GitProcess,
  type GitRunner,
  type GitRunOptions,
  type GitRunResult,
  type GitStartOptions,
  type GitStream,
  type GitStreamExit,
  processGitRunner,
} from "./git/run-git";
export {
  GIT_SERVICE_CONFIG_KEYS,
  GIT_SERVICES,
  type GitConfigValue,
  type GitService,
  type GitServiceConfig,
  type GitServiceConfigKey,
  type GitServiceRequest,
} from "./git/service";
export type {
  ArchiveBranchResult,
  ArchiveRefInfo,
  BranchInfo,
  ChangedEntry,
  ChangedPath,
  ChangeStatus,
  CommitInfo,
  CommitMergeRequest,
  CommitRequest,
  CommitResult,
  CreateBranchResult,
  CreateDemoRefsResult,
  CreateRefResult,
  CreateTagRequest,
  CreateTagResult,
  DeleteBranchResult,
  DemoRefInfo,
  FastForwardBranchResult,
  FileChanges,
  GitVersion,
  MergeConflict,
  MergeConflictKind,
  MergeResolution,
  MergeStage,
  MergeTreeOptions,
  MergeTreeResult,
  PathCommit,
  RecordedSignature,
  RefConflict,
  RefHead,
  RefTarget,
  RemoteBranchInfo,
  Signature,
  TagInfo,
  TrailerCommit,
  WorkspaceFileInfo,
  WriteCommitRequest,
  WrittenCommit,
} from "./git/types";
export { parseGitVersion, supportsMergeTree } from "./git/version";
export { isNormalizedWorkspacePath, normalizeWorkspacePath } from "./paths";
