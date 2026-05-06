import {
  commitBranchState,
  createBranchRecord,
  deepClone,
  getState,
  removeBranch,
  restoreBranchSnapshot,
  setCurrentBranch,
  updateNotice,
  upsertBranch,
} from "../state/store.js";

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

export function createBranch(name, baseState) {
  const normalizedName = normalizeBranchName(name);
  const arena = getState();

  if (!normalizedName) {
    throw new Error("Branch name cannot be empty.");
  }

  if (arena.branches[normalizedName]) {
    throw new Error(`Branch "${normalizedName}" already exists.`);
  }

  const currentBranch = arena.branches[arena.currentBranch];
  const seedState = deepClone(baseState ?? currentBranch.state);
  const nextBranch = createBranchRecord(
    normalizedName,
    seedState,
    arena.currentBranch
  );

  upsertBranch(nextBranch);
  updateNotice(`Created branch "${normalizedName}" from ${arena.currentBranch}.`);

  return nextBranch;
}

export function switchBranch(name) {
  requireBranch(name);
  setCurrentBranch(name);
  updateNotice(`Switched to branch "${name}".`);
}

export function listBranches() {
  return Object.values(getState().branches);
}

export function deleteBranch(name) {
  const arena = getState();

  if (name === "main") {
    throw new Error("The main branch cannot be deleted.");
  }

  if (arena.currentBranch === name) {
    throw new Error("Switch branches before deleting the active branch.");
  }

  requireBranch(name);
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
  requireBranch(name);
  commitBranchState(name, deepClone(nextState), label, metadata);
  updateNotice(`${name}: ${label}`);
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
