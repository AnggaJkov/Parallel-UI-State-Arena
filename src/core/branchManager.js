import {
  commitBranchState,
  createBranchRecord,
  DIVERGENCE_THRESHOLD,
  deepClone,
  getState,
  MAX_BRANCH_COMMITS,
  removeBranch,
  restoreBranchSnapshot,
  setCurrentBranch,
  updateNotice,
  upsertBranch,
} from "../state/store.js";

const ALLOWED_PREFIXES = [
  "feature/",
  "fix/",
  "hotfix/",
  "refactor/",
  "experiment/",
];

function requireBranch(name) {
  const branch = getState().branches[name];

  if (!branch) {
    throw new Error(`Branch "${name}" does not exist.`);
  }

  return branch;
}

function normalizeBranchName(name) {
  return name.trim();
}

function validateBranchName(name) {
  if (name === "main") {
    return;
  }

  if (!name.includes("/")) {
    throw new Error('Branch names must follow "<type>/<short-description>".');
  }

  if (!ALLOWED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    throw new Error(
      `Branch prefix must be one of: ${ALLOWED_PREFIXES.join(", ")}`
    );
  }

  if (name.length < 5) {
    throw new Error("Branch name must be at least 5 characters long.");
  }
}

function requireBranchHealth(branch) {
  if (branch.health?.isBlocked) {
    throw new Error(
      `Branch "${branch.name}" reached the ${MAX_BRANCH_COMMITS} commit limit. Merge or rebase before continuing.`
    );
  }
}

export function createBranch(name, baseBranchName) {
  const normalizedName = normalizeBranchName(name);
  const arena = getState();

  if (!normalizedName) {
    throw new Error("Branch name cannot be empty.");
  }

  validateBranchName(normalizedName);

  if (arena.branches[normalizedName]) {
    throw new Error(`Branch "${normalizedName}" already exists.`);
  }

  if (normalizedName !== "main" && !baseBranchName) {
    throw new Error('A base branch is required for every branch except "main".');
  }

  if (normalizedName === "main" && baseBranchName !== null) {
    throw new Error('The "main" branch must be created with a null base.');
  }

  const baseBranch =
    normalizedName === "main"
      ? null
      : arena.branches[baseBranchName ?? arena.currentBranch];

  if (normalizedName !== "main" && !baseBranch) {
    throw new Error(`Base branch "${baseBranchName}" does not exist.`);
  }

  const seedState = deepClone(baseBranch?.state);
  const nextBranch = createBranchRecord(
    normalizedName,
    seedState,
    baseBranch?.name ?? null
  );

  upsertBranch(nextBranch);
  updateNotice(
    `Created branch "${normalizedName}" from ${baseBranch?.name ?? "origin"}.`
  );

  return nextBranch;
}

export function switchBranch(name) {
  requireBranch(name);
  setCurrentBranch(name);
  updateNotice(`Switched to branch "${name}".`);
}

export function listBranches() {
  const arena = getState();

  return Object.values(arena.branches).map((branch) => ({
    name: branch.name,
    base: branch.base,
    commitsCount: branch.commitCount ?? Math.max(0, branch.history.length - 1),
    isActive: branch.name === arena.currentBranch,
    health: branch.health,
  }));
}

export function deleteBranch(name) {
  const arena = getState();

  if (name === "main") {
    throw new Error("The main branch cannot be deleted.");
  }

  if (arena.currentBranch === name) {
    throw new Error("Switch branches before deleting the active branch.");
  }

  const branch = requireBranch(name);

  if (!branch.history.some((entry) => entry.metadata?.kind === "merge")) {
    throw new Error('Branch must be merged or explicitly abandoned before deletion.');
  }

  removeBranch(name);
  updateNotice(`Deleted branch "${name}".`);
}

export function getBranch(name) {
  return requireBranch(name);
}

export function getCurrentBranch() {
  const arena = getState();
  return arena.branches[arena.currentBranch];
}

export function replaceBranchState(name, nextState, label, metadata = {}) {
  const branch = requireBranch(name);

  if (name === "main" && metadata.kind !== "merge" && metadata.kind !== "restore") {
    throw new Error('Direct modification on "main" is not allowed.');
  }

  requireBranchHealth(branch);
  commitBranchState(name, deepClone(nextState), label, metadata);
  const updatedBranch = getBranch(name);
  const warnings = updatedBranch.health?.warnings ?? [];
  const suffix = warnings.length
    ? ` Warnings: ${warnings.join(" | ")}.`
    : "";
  updateNotice(`${name}: ${label}.${suffix}`);
}

export function updateCurrentBranch(recipe, label) {
  const arena = getState();
  const current = arena.branches[arena.currentBranch];
  const draft = deepClone(current.state);

  recipe(draft);

  replaceBranchState(
    arena.currentBranch,
    draft,
    label,
    { kind: "state-update" }
  );

  return draft;
}

export function restoreSnapshot(name, commitId) {
  requireBranch(name);
  restoreBranchSnapshot(name, commitId);
  updateNotice(`Restored ${name} to snapshot "${commitId}".`);
}

export function getBranchRules() {
  return {
    allowedPrefixes: [...ALLOWED_PREFIXES],
    maxBranchCommits: MAX_BRANCH_COMMITS,
    divergenceThreshold: DIVERGENCE_THRESHOLD,
  };
}
