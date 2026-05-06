const listeners = new Set();
const MAX_BRANCH_COMMITS = 10;
const DIVERGENCE_THRESHOLD = 5;

let commitCounter = 0;

export function deepClone(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

export function createDefaultUIState() {
  return {
    theme: {
      mode: "sunrise",
      accent: "#ff6b6b",
    },
    layout: "kanban",
    widgets: {
      navbar: true,
      sidebar: true,
      inspector: false,
    },
    tasks: [
      { id: "task-1", title: "Map branch interactions", done: false },
      { id: "task-2", title: "Visualize UI state", done: true },
    ],
  };
}

function createCommit(state, label, metadata = {}) {
  commitCounter += 1;

  return {
    id: `commit-${commitCounter}`,
    label,
    metadata,
    timestamp: new Date().toISOString(),
    state: deepClone(state),
  };
}

export function createBranchRecord(name, baseState, parentBranch = null) {
  const snapshot = deepClone(baseState ?? createDefaultUIState());

  return {
    name,
    base: parentBranch,
    parentBranch,
    baseSnapshot: deepClone(snapshot),
    state: deepClone(snapshot),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    history: [createCommit(snapshot, `Initialized ${name}`, { kind: "branch" })],
    commitCount: 0,
    health: {
      isBlocked: false,
      warnings: [],
      divergence: 0,
    },
  };
}

function getBranchHealth(branch) {
  const commitCount = Math.max(0, branch.history.length - 1);
  const divergence = branch.base ? commitCount : 0;
  const warnings = [];

  if (commitCount >= MAX_BRANCH_COMMITS) {
    warnings.push("Branch too long-lived");
  }

  if (divergence >= DIVERGENCE_THRESHOLD) {
    warnings.push("Rebase or merge required");
  }

  return {
    commitCount,
    isBlocked: branch.name !== "main" && commitCount >= MAX_BRANCH_COMMITS,
    warnings,
    divergence,
  };
}

function createInitialStoreState() {
  const mainBranch = createBranchRecord("main", createDefaultUIState(), null);

  return {
    branches: {
      main: mainBranch,
    },
    currentBranch: "main",
    mergePreview: null,
    activeDiff: {
      left: "main",
      right: "main",
      changes: [],
    },
    lastNotice: "Arena ready. Create branches and start shaping UI state.",
  };
}

let state = createInitialStoreState();

function notify() {
  for (const listener of listeners) {
    listener(getState());
  }
}

function update(updater) {
  state = updater(state);
  notify();
  return state;
}

export function getState() {
  return deepClone(state);
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateNotice(message) {
  update((current) => ({
    ...current,
    lastNotice: message,
  }));
}

export function upsertBranch(record) {
  update((current) => ({
    ...current,
    branches: {
      ...current.branches,
      [record.name]: record,
    },
  }));
}

export function updateBranch(name, recipe) {
  update((current) => {
    const branch = current.branches[name];

    if (!branch) {
      throw new Error(`Branch "${name}" does not exist.`);
    }

    const nextBranch = recipe(deepClone(branch));

    return {
      ...current,
      branches: {
        ...current.branches,
        [name]: nextBranch,
      },
    };
  });
}

export function removeBranch(name) {
  update((current) => {
    const nextBranches = { ...current.branches };
    delete nextBranches[name];

    return {
      ...current,
      branches: nextBranches,
      currentBranch:
        current.currentBranch === name ? "main" : current.currentBranch,
    };
  });
}

export function setCurrentBranch(name) {
  update((current) => ({
    ...current,
    currentBranch: name,
  }));
}

export function commitBranchState(name, nextState, label, metadata = {}) {
  update((current) => {
    const branch = current.branches[name];

    if (!branch) {
      throw new Error(`Branch "${name}" does not exist.`);
    }

    const snapshot = deepClone(nextState);
    const nextHistory = [
      ...branch.history,
      createCommit(snapshot, label, metadata),
    ];
    const nextHealth = getBranchHealth({
      ...branch,
      history: nextHistory,
    });

    return {
      ...current,
      branches: {
        ...current.branches,
        [name]: {
          ...branch,
          state: snapshot,
          updatedAt: new Date().toISOString(),
          history: nextHistory,
          commitCount: nextHealth.commitCount,
          health: nextHealth,
        },
      },
    };
  });
}

export function restoreBranchSnapshot(name, commitId) {
  update((current) => {
    const branch = current.branches[name];

    if (!branch) {
      throw new Error(`Branch "${name}" does not exist.`);
    }

    const snapshot = branch.history.find((entry) => entry.id === commitId);

    if (!snapshot) {
      throw new Error(`Commit "${commitId}" was not found in ${name}.`);
    }

    const restoredState = deepClone(snapshot.state);
    const nextHistory = [
      ...branch.history,
      createCommit(restoredState, `Restored ${commitId}`, {
        kind: "restore",
        restoredFrom: commitId,
      }),
    ];
    const nextHealth = getBranchHealth({
      ...branch,
      history: nextHistory,
    });

    return {
      ...current,
      branches: {
        ...current.branches,
        [name]: {
          ...branch,
          state: restoredState,
          updatedAt: new Date().toISOString(),
          history: nextHistory,
          commitCount: nextHealth.commitCount,
          health: nextHealth,
        },
      },
      currentBranch: name,
    };
  });
}

export function setMergePreview(preview) {
  update((current) => ({
    ...current,
    mergePreview: preview
      ? {
          ...preview,
          conflicts: preview.conflicts.map((conflict) => ({
            ...conflict,
            resolution: conflict.resolution ?? null,
          })),
        }
      : null,
  }));
}

export function updateConflictResolution(path, resolution) {
  update((current) => {
    if (!current.mergePreview) {
      return current;
    }

    return {
      ...current,
      mergePreview: {
        ...current.mergePreview,
        conflicts: current.mergePreview.conflicts.map((conflict) =>
          conflict.path === path
            ? {
                ...conflict,
                resolution,
              }
            : conflict
        ),
      },
    };
  });
}

export function clearMergePreview() {
  update((current) => ({
    ...current,
    mergePreview: null,
  }));
}

export function setActiveDiff(nextDiff) {
  update((current) => ({
    ...current,
    activeDiff: nextDiff,
  }));
}

export function resetStore() {
  state = createInitialStoreState();
  notify();
}

export { DIVERGENCE_THRESHOLD, MAX_BRANCH_COMMITS };
