export type ReviewScope = "branch" | "commits" | "all";

export type ChangeStatus = "modified" | "added" | "deleted" | "renamed" | "type-changed";

export type ReviewFileKind = "text" | "binary" | "image";

export type ReviewCommitKind = "commit" | "working-tree";

export interface ReviewFileComparison {
  status: ChangeStatus;
  oldPath: string | null;
  newPath: string | null;
  displayPath: string;
}

export interface FileClassification {
  kind: ReviewFileKind;
  mimeType: string | null;
}

export interface ReviewFile extends FileClassification {
  id: string;
  path: string;
  worktreeStatus: ChangeStatus | null;
  hasWorkingTreeFile: boolean;
  /** Diff comparison to render for the file in the current scope.
   *  - branch scope: merge-base/base ref vs HEAD
   *  - commits scope: commit vs commit^ (populated when loaded via request-commit) */
  gitDiff: ReviewFileComparison | null;
}

export interface ReviewCommitInfo {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorDate: string;
  kind: ReviewCommitKind;
}

export interface ReviewFileContents extends FileClassification {
  originalContent: string;
  modifiedContent: string;
  originalExists: boolean;
  modifiedExists: boolean;
  originalPreviewUrl: string | null;
  modifiedPreviewUrl: string | null;
}

export type CommentSide = "original" | "modified" | "file";

interface FileReference {
  fileId: string;
  scope: ReviewScope;
  /** Commit SHA when scope === "commits". */
  commitSha?: string | null;
}

export interface DiffReviewComment extends FileReference {
  id: string;
  /** Short commit identifier to render in the prompt (e.g. first 7 chars of SHA). */
  commitShort?: string | null;
  commitKind?: ReviewCommitKind | null;
  beforeRefresh?: boolean;
  side: CommentSide;
  startLine: number | null;
  endLine: number | null;
  body: string;
}

export interface ReviewSubmitPayload {
  type: "submit";
  overallComment: string;
  comments: DiffReviewComment[];
  /**
   * True means this is a close-recovery draft and must stay editor-only.
   * Only literal false permits an explicit submission to trigger an agent turn;
   * malformed or missing values are normalized to true by the host.
   */
  draft: boolean;
}

export interface ReviewCancelPayload {
  type: "cancel";
}

interface RequestId {
  requestId: string;
}
type FileRequest = RequestId & FileReference;
interface CommitRequest extends RequestId {
  sha: string;
}

export interface ReviewRequestFilePayload extends FileRequest {
  type: "request-file";
}

export interface ReviewRequestCommitPayload extends CommitRequest {
  type: "request-commit";
}

export interface ReviewRequestReviewDataPayload extends RequestId {
  type: "request-review-data";
}

export interface ReviewClipboardReadPayload extends RequestId {
  type: "clipboard-read";
}

export interface ReviewClipboardWritePayload extends Partial<RequestId> {
  type: "clipboard-write";
  text: string;
}

export type ReviewWindowMessage =
  | ReviewSubmitPayload
  | ReviewCancelPayload
  | ReviewRequestFilePayload
  | ReviewRequestCommitPayload
  | ReviewRequestReviewDataPayload
  | ReviewClipboardReadPayload
  | ReviewClipboardWritePayload;

export interface ReviewFileDataMessage extends FileRequest, ReviewFileContents {
  type: "file-data";
}

export interface ReviewFileErrorMessage extends FileRequest {
  type: "file-error";
  message: string;
}

export interface ReviewCommitDataMessage extends CommitRequest {
  type: "commit-data";
  files: ReviewFile[];
}

export interface ReviewCommitErrorMessage extends CommitRequest {
  type: "commit-error";
  message: string;
}

export interface ReviewReviewDataMessage extends RequestId, ReviewSnapshot {
  type: "review-data";
}

export interface ReviewReviewDataErrorMessage extends RequestId {
  type: "review-data-error";
  message: string;
}

export interface ReviewClipboardDataMessage extends RequestId {
  type: "clipboard-data";
  text: string;
  message?: string;
}

export interface ReviewClipboardWriteResult extends RequestId {
  type: "clipboard-write-result";
  success: boolean;
}

export interface ReviewWorkingTreeChangedMessage {
  type: "working-tree-changed";
  changedAt: number;
}

export type ReviewHostMessage =
  | ReviewFileDataMessage
  | ReviewFileErrorMessage
  | ReviewCommitDataMessage
  | ReviewCommitErrorMessage
  | ReviewReviewDataMessage
  | ReviewReviewDataErrorMessage
  | ReviewClipboardDataMessage
  | ReviewClipboardWriteResult
  | ReviewWorkingTreeChangedMessage;

interface ReviewSnapshot {
  files: ReviewFile[];
  commits: ReviewCommitInfo[];
  branchBaseRef: string | null;
  branchMergeBaseSha: string | null;
  repositoryHasHead: boolean;
}

export interface ReviewWindowData extends ReviewSnapshot {
  repoRoot: string;
}
