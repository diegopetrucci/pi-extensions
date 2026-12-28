// Generated copy of shared/footer/git-status.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { MAX_NODE_TIMER_DELAY_MS } from "./timer-limits.ts";
import { pullRequestNumber } from "./git-references.ts";
import { spawn } from "node:child_process";

export type GitStatusSnapshot = {
  branch?: string;
  detached?: boolean;
  staged: number;
  unstaged: number;
  untracked: number;
  conflict: number;
  ahead: number;
  behind: number;
};

export type PullRequestSnapshot = {
  number?: number | string;
};

export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
};

export type CommandRunner = typeof defaultRunner;

export type RunCommandSafelyResult =
  | { kind: "ok"; result: CommandResult }
  | { kind: "transient" }
  | { kind: "unavailable" };

type CommandFailure = Exclude<RunCommandSafelyResult, { kind: "ok" }>;

export type TimerHandle = unknown;

export type Clock = {
  setInterval(callback: () => void, ms: number): TimerHandle;
  clearInterval(handle: TimerHandle): void;
};

export type GitFooterCacheOptions = {
  cwd: () => string;
  canRun?: () => boolean;
  runner?: CommandRunner;
  clock?: Clock;
  refreshIntervalMs?: number;
  gitTimeoutMs?: number;
  ghTimeoutMs?: number;
  onChange?: () => void;
};

const BRANCH_HEAD_PREFIX = "# branch.head ";
const BRANCH_AB_PREFIX = "# branch.ab ";
const STATUS_SEPARATOR = " • ";
// Node replaces delays above the signed 32-bit limit with 1 ms.
export const DEFAULT_REFRESH_INTERVAL_MS = 8_000;
export const DEFAULT_GIT_TIMEOUT_MS = 1_500;
export const DEFAULT_GH_TIMEOUT_MS = 3_000;
export const GIT_STATUS_ARGS = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "status",
  "--porcelain=v2",
  "--branch",
] as const;
export const GH_PR_VIEW_ARGS = ["pr", "view", "--json", "number,headRefName", "--"] as const;

function createEmptyGitStatus(): GitStatusSnapshot {
  return {
    branch: undefined,
    staged: 0,
    unstaged: 0,
    untracked: 0,
    conflict: 0,
    ahead: 0,
    behind: 0,
  };
}

function positiveCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function addTrackedStatusCounts(status: GitStatusSnapshot, xy: string): void {
  if (xy.length !== 2) return;
  if (xy[0] !== ".") status.staged += 1;
  if (xy[1] !== ".") status.unstaged += 1;
}

function parseBranchAheadBehind(line: string, status: GitStatusSnapshot): void {
  const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
  if (!match) return;
  status.ahead = Number.parseInt(match[1]!, 10);
  status.behind = Number.parseInt(match[2]!, 10);
}

export function parseGitStatusPorcelainV2(output: string): GitStatusSnapshot {
  const status = createEmptyGitStatus();

  for (const rawLine of output.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;

    if (line.startsWith(BRANCH_HEAD_PREFIX)) {
      status.branch = line.slice(BRANCH_HEAD_PREFIX.length).trim() || undefined;
      continue;
    }

    if (line.startsWith(BRANCH_AB_PREFIX)) {
      parseBranchAheadBehind(line, status);
      continue;
    }

    if (line.startsWith("1 ") || line.startsWith("2 ")) {
      addTrackedStatusCounts(status, line.slice(2, 4));
      continue;
    }

    if (line.startsWith("u ")) {
      status.conflict += 1;
      continue;
    }

    if (line.startsWith("? ")) status.untracked += 1;
  }

  if (status.branch === "(detached)") {
    status.detached = true;
    status.branch = "detached";
  }
  return status;
}

export function formatGitStatusFooterSegment(
  status: GitStatusSnapshot | undefined,
): string | undefined {
  if (!status) return undefined;

  const parts: string[] = [];
  const indicators: Array<[string, number]> = [
    ["!", positiveCount(status.conflict)],
    ["+", positiveCount(status.staged)],
    ["~", positiveCount(status.unstaged)],
    ["?", positiveCount(status.untracked)],
    ["↑", positiveCount(status.ahead)],
    ["↓", positiveCount(status.behind)],
  ];

  for (const [prefix, count] of indicators) {
    if (count > 0) parts.push(`${prefix}${count}`);
  }

  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function formatPullRequestFooterSegment(
  pullRequest: PullRequestSnapshot | undefined,
): string | undefined {
  const number = pullRequestNumber(pullRequest?.number);
  return number === undefined ? undefined : `PR #${number}`;
}

export function formatGitFooterStatus(
  status: GitStatusSnapshot | undefined,
  pullRequest: PullRequestSnapshot | undefined,
): string | undefined {
  const parts = [
    formatGitStatusFooterSegment(status),
    formatPullRequestFooterSegment(pullRequest),
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(STATUS_SEPARATOR) : undefined;
}

export function parsePullRequestJson(
  stdout: string,
  branch?: string,
): PullRequestSnapshot | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;

  const record = parsed as Record<string, unknown>;
  // gh interprets numeric branch names as PR numbers. Reject unrelated heads.
  if (
    branch &&
    (record.headRefName !== undefined || /^\d+$/.test(branch)) &&
    record.headRefName !== branch
  )
    return undefined;
  const snapshot: PullRequestSnapshot = {};
  if (typeof record.number === "number" || typeof record.number === "string") {
    snapshot.number = record.number;
  }
  return snapshot;
}

function gitStatusSnapshotsEqual(
  left: GitStatusSnapshot | undefined,
  right: GitStatusSnapshot | undefined,
): boolean {
  return (
    left?.branch === right?.branch &&
    left?.detached === right?.detached &&
    left?.staged === right?.staged &&
    left?.unstaged === right?.unstaged &&
    left?.untracked === right?.untracked &&
    left?.conflict === right?.conflict &&
    left?.ahead === right?.ahead &&
    left?.behind === right?.behind
  );
}

function pullRequestSnapshotsEqual(
  left: PullRequestSnapshot | undefined,
  right: PullRequestSnapshot | undefined,
): boolean {
  return left?.number === right?.number;
}

export function defaultRunner(
  command: string,
  args: readonly string[],
  options: { cwd: string; signal: AbortSignal },
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, [...args], {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      reject(error);
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (result: CommandResult | Error) => {
      if (settled) return;
      settled = true;
      options.signal.removeEventListener("abort", onAbort);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    const onAbort = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore: process may already be gone.
      }
      finish(new Error("aborted"));
    };

    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", finish);
    child.on("close", (code) => finish({ stdout, stderr, exitCode: code }));

    if (options.signal.aborted) {
      onAbort();
      return;
    }
    options.signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function defaultClock(): Clock {
  return {
    setInterval(callback, ms) {
      const handle = setInterval(callback, ms);
      (handle as { unref?: () => void }).unref?.();
      return handle;
    },
    clearInterval(handle) {
      clearInterval(handle as ReturnType<typeof setInterval>);
    },
  };
}

function isCommandUnavailableError(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { code?: unknown }).code === "ENOENT";
}

export class GitFooterCache {
  private readonly cwd: () => string;
  private readonly canRun: () => boolean;
  private readonly runner: CommandRunner;
  private readonly clock: Clock;
  private readonly refreshIntervalMs: number;
  private readonly gitTimeoutMs: number;
  private readonly ghTimeoutMs: number;
  private readonly onChange: (() => void) | undefined;

  private intervalHandle: TimerHandle | undefined;
  private readonly inflightControllers = new Set<AbortController>();
  private disposed = false;
  private refreshVersion = 0;
  private refreshInFlight: Promise<void> | undefined;
  private statusSnapshot: GitStatusSnapshot | undefined;
  private pullRequestSnapshot: PullRequestSnapshot | undefined;

  constructor(options: GitFooterCacheOptions) {
    this.cwd = options.cwd;
    this.canRun = options.canRun ?? (() => true);
    this.runner = options.runner ?? defaultRunner;
    this.clock = options.clock ?? defaultClock();
    this.refreshIntervalMs = options.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS;
    this.gitTimeoutMs = options.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
    this.ghTimeoutMs = options.ghTimeoutMs ?? DEFAULT_GH_TIMEOUT_MS;
    this.onChange = options.onChange;

    this.intervalHandle = this.clock.setInterval(
      () => {
        void this.refresh();
      },
      Math.min(this.refreshIntervalMs, MAX_NODE_TIMER_DELAY_MS),
    );
    void this.refresh();
  }

  getStatusSnapshot(): GitStatusSnapshot | undefined {
    return this.statusSnapshot;
  }

  getPullRequestSnapshot(): PullRequestSnapshot | undefined {
    return this.pullRequestSnapshot;
  }

  branchChanged(): Promise<void> {
    this.cancelRefresh();
    this.statusSnapshot = undefined;
    this.pullRequestSnapshot = undefined;
    return this.refresh();
  }

  private cancelRefresh(): void {
    // A runner can still return a result after cancellation and a new trust grant.
    this.refreshVersion += 1;
    this.refreshInFlight = undefined;
    for (const controller of this.inflightControllers) controller.abort();
    this.inflightControllers.clear();
  }

  private checkRefreshAllowed(version: number): boolean {
    if (this.disposed || version !== this.refreshVersion) return false;
    if (this.canRun()) return true;

    this.cancelRefresh();
    const previousStatusSnapshot = this.statusSnapshot;
    const previousPullRequestSnapshot = this.pullRequestSnapshot;
    this.statusSnapshot = undefined;
    this.pullRequestSnapshot = undefined;
    this.emitChangeIfSnapshotsChanged(previousStatusSnapshot, previousPullRequestSnapshot);
    return false;
  }

  refresh(): Promise<void> {
    const version = this.refreshVersion;
    if (!this.checkRefreshAllowed(version)) return Promise.resolve();
    if (this.refreshInFlight) return this.refreshInFlight;
    const run = this.runRefresh(version)
      .finally(() => {
        if (version === this.refreshVersion) this.refreshInFlight = undefined;
      })
      .catch(() => undefined);
    this.refreshInFlight = run;
    return run;
  }

  private async runRefresh(version: number): Promise<void> {
    const previousStatusSnapshot = this.statusSnapshot;
    const previousPullRequestSnapshot = this.pullRequestSnapshot;

    const result = await this.fetchGitStatus();
    if (!this.checkRefreshAllowed(version)) return;
    if (result.kind === "transient") return;
    if (result.kind === "not-a-repo" || result.kind === "unavailable") {
      this.statusSnapshot = undefined;
      this.pullRequestSnapshot = undefined;
      this.emitChangeIfSnapshotsChanged(previousStatusSnapshot, previousPullRequestSnapshot);
      return;
    }

    const status = result.status;
    this.statusSnapshot = status;

    const branch = status.detached ? undefined : status.branch;
    const branchChanged =
      branch !== previousStatusSnapshot?.branch || !!previousStatusSnapshot?.detached;

    if (branchChanged) this.pullRequestSnapshot = undefined;

    if (!branch) {
      this.pullRequestSnapshot = undefined;
      this.emitChangeIfSnapshotsChanged(previousStatusSnapshot, previousPullRequestSnapshot);
      return;
    }

    const pr = await this.fetchPullRequest(branch);
    if (!this.checkRefreshAllowed(version)) return;
    if (pr.kind === "ok") this.pullRequestSnapshot = pr.pullRequest;
    else if (pr.kind === "not-found" || pr.kind === "unavailable")
      this.pullRequestSnapshot = undefined;

    this.emitChangeIfSnapshotsChanged(previousStatusSnapshot, previousPullRequestSnapshot);
  }

  private emitChangeIfSnapshotsChanged(
    previousStatusSnapshot: GitStatusSnapshot | undefined,
    previousPullRequestSnapshot: PullRequestSnapshot | undefined,
  ): void {
    if (this.disposed) return;
    if (
      gitStatusSnapshotsEqual(previousStatusSnapshot, this.statusSnapshot) &&
      pullRequestSnapshotsEqual(previousPullRequestSnapshot, this.pullRequestSnapshot)
    ) {
      return;
    }
    try {
      this.onChange?.();
    } catch {
      // Rendering hooks should not break refreshes.
    }
  }

  private async fetchGitStatus(): Promise<
    { kind: "ok"; status: GitStatusSnapshot } | { kind: "not-a-repo" } | CommandFailure
  > {
    const result = await this.runCommandSafely("git", GIT_STATUS_ARGS, this.gitTimeoutMs);
    if (result.kind !== "ok") return result;
    if (result.result.exitCode !== 0) return { kind: "not-a-repo" };
    return { kind: "ok", status: parseGitStatusPorcelainV2(result.result.stdout) };
  }

  private async fetchPullRequest(
    branch: string,
  ): Promise<
    | { kind: "ok"; pullRequest: PullRequestSnapshot | undefined }
    | { kind: "not-found" }
    | CommandFailure
  > {
    const result = await this.runCommandSafely(
      "gh",
      [...GH_PR_VIEW_ARGS, branch],
      this.ghTimeoutMs,
    );
    if (result.kind !== "ok") return result;
    if (result.result.exitCode !== 0) return { kind: "not-found" };
    return { kind: "ok", pullRequest: parsePullRequestJson(result.result.stdout, branch) };
  }

  private async runCommandSafely(
    command: string,
    args: readonly string[],
    timeoutMs: number,
  ): Promise<RunCommandSafelyResult> {
    if (this.disposed) return { kind: "transient" };
    const controller = new AbortController();
    this.inflightControllers.add(controller);
    const timeoutId = setTimeout(
      () => controller.abort(),
      Math.min(timeoutMs, MAX_NODE_TIMER_DELAY_MS),
    );
    try {
      const result = await this.runner(command, args, {
        cwd: this.cwd(),
        signal: controller.signal,
      });
      return { kind: "ok", result };
    } catch (error) {
      return isCommandUnavailableError(error) ? { kind: "unavailable" } : { kind: "transient" };
    } finally {
      clearTimeout(timeoutId);
      this.inflightControllers.delete(controller);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.intervalHandle !== undefined) {
      this.clock.clearInterval(this.intervalHandle);
      this.intervalHandle = undefined;
    }
    this.cancelRefresh();
  }
}
