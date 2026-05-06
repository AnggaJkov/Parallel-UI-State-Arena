import {
  clearMergePreview,
  getState,
  resetStore,
  setActiveDiff,
  setMergePreview,
  subscribe,
  updateConflictResolution,
  updateNotice,
} from "../state/store.js";
import {
  createBranch,
  deleteBranch,
  getBranch,
  getBranchRules,
  listBranches,
  restoreSnapshot,
  replaceBranchState,
  switchBranch,
  updateCurrentBranch,
} from "../core/branchManager.js";
import { merge } from "../core/mergeEngine.js";
import { rebase } from "../core/rebaseEngine.js";
import { resolveConflicts } from "../core/conflictResolver.js";
import { compare } from "../utils/diff.js";

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function pretty(value) {
  return escapeHtml(JSON.stringify(value, null, 2));
}

function branchOptions(selected) {
  return listBranches()
    .map(
      (branch) => `
        <option value="${escapeHtml(branch.name)}" ${
          branch.name === selected ? "selected" : ""
        }>
          ${escapeHtml(branch.name)}
        </option>
      `
    )
    .join("");
}

function renderBranches(arena) {
  return listBranches()
    .map((branch) => {
      const isActive = branch.isActive;
      const warnings = branch.health?.warnings?.length
        ? `<p class="branch-warning">${escapeHtml(branch.health.warnings.join(" | "))}</p>`
        : "";

      return `
        <article class="branch-card ${isActive ? "is-active" : ""}">
          <div>
            <strong>${escapeHtml(branch.name)}</strong>
            <p>Base: ${escapeHtml(branch.base ?? "origin")}</p>
            <p>${branch.commitsCount} branch commits</p>
            ${warnings}
          </div>
          <div class="branch-card__actions">
            <button data-action="switch-branch" data-branch="${escapeHtml(branch.name)}">
              ${isActive ? "Active" : "Switch"}
            </button>
            ${
              branch.name !== "main"
                ? `<button data-action="delete-branch" data-branch="${escapeHtml(
                    branch.name
                  )}" class="ghost">Delete</button>`
                : ""
            }
          </div>
        </article>
      `;
    })
    .join("");
}

function renderTasks(tasks) {
  return tasks
    .map(
      (task) => `
        <li class="task-item">
          <label>
            <input
              type="checkbox"
              data-action="toggle-task"
              data-task-id="${escapeHtml(task.id)}"
              ${task.done ? "checked" : ""}
            />
            <span class="${task.done ? "is-done" : ""}">${escapeHtml(task.title)}</span>
          </label>
          <button data-action="remove-task" data-task-id="${escapeHtml(task.id)}" class="ghost">
            Remove
          </button>
        </li>
      `
    )
    .join("");
}

function renderHistory(branch) {
  return [...branch.history]
    .reverse()
    .map(
      (entry) => `
        <article class="history-entry">
          <div>
            <strong>${escapeHtml(entry.label)}</strong>
            <p>${escapeHtml(entry.id)} · ${escapeHtml(
              new Date(entry.timestamp).toLocaleString()
            )}</p>
          </div>
          <button
            data-action="restore-history"
            data-branch="${escapeHtml(branch.name)}"
            data-commit-id="${escapeHtml(entry.id)}"
            class="ghost"
          >
            Restore
          </button>
        </article>
      `
    )
    .join("");
}

function renderDiff(diffState) {
  if (!diffState || !diffState.changes.length) {
    return `<p class="empty-state">No diff yet. Compare two branches or make some changes.</p>`;
  }

  return diffState.changes
    .map(
      (change) => `
        <article class="diff-entry diff-entry--${escapeHtml(change.type)}">
          <strong>${escapeHtml(change.path)}</strong>
          <p>${escapeHtml(change.type.toUpperCase())}</p>
          <pre>before: ${pretty(change.before)}</pre>
          <pre>after: ${pretty(change.after)}</pre>
        </article>
      `
    )
    .join("");
}

function renderConflicts(preview) {
  if (!preview) {
    return `<p class="empty-state">No merge preview active.</p>`;
  }

  if (!preview.conflicts.length) {
    return `
      <div class="merge-clean">
        <p>No conflicts detected. This merge can be committed immediately.</p>
        <button data-action="finalize-merge">Finalize Merge</button>
      </div>
    `;
  }

  return `
    <div class="conflicts">
      ${preview.conflicts
        .map((conflict) => {
          const strategy = conflict.resolution?.strategy ?? "manual";
          const manualValue =
            typeof conflict.resolution?.manualValue === "undefined"
              ? ""
              : JSON.stringify(conflict.resolution.manualValue);

          return `
            <article class="conflict-card">
              <div class="conflict-card__header">
                <strong>${escapeHtml(conflict.path)}</strong>
                <span>${escapeHtml(strategy)}</span>
              </div>
              <div class="conflict-card__values">
                <pre>current: ${pretty(conflict.currentValue)}</pre>
                <pre>incoming: ${pretty(conflict.incomingValue)}</pre>
              </div>
              <div class="conflict-card__actions">
                <button data-action="resolve-conflict" data-path="${escapeHtml(
                  conflict.path
                )}" data-strategy="accept_current" class="ghost">
                  Keep current
                </button>
                <button data-action="resolve-conflict" data-path="${escapeHtml(
                  conflict.path
                )}" data-strategy="accept_incoming" class="ghost">
                  Take incoming
                </button>
                <button data-action="prompt-manual-resolution" data-path="${escapeHtml(
                  conflict.path
                )}" data-current="${escapeHtml(
                  JSON.stringify(conflict.currentValue)
                )}" data-incoming="${escapeHtml(
                  JSON.stringify(conflict.incomingValue)
                )}" class="ghost">
                  Manual JSON
                </button>
              </div>
              <p class="manual-preview">Manual: ${escapeHtml(manualValue || "not set")}</p>
            </article>
          `;
        })
        .join("")}
      <div class="merge-actions">
        <button data-action="finalize-merge">Finalize Merge</button>
        <button data-action="cancel-merge" class="ghost">Cancel</button>
      </div>
    </div>
  `;
}

function render(root) {
  const arena = getState();
  const currentBranch = arena.branches[arena.currentBranch];
  const rules = getBranchRules();
  const mergeSource =
    arena.mergePreview?.sourceName ??
    Object.keys(arena.branches).find((name) => name !== arena.currentBranch) ??
    arena.currentBranch;
  const mergeTarget = arena.mergePreview?.targetName ?? arena.currentBranch;
  const diffLeft = arena.activeDiff?.left ?? "main";
  const diffRight = arena.activeDiff?.right ?? arena.currentBranch;

  root.innerHTML = `
    <main class="arena-shell">
      <section class="hero">
        <div>
          <p class="eyebrow">Parallel UI State Arena</p>
          <h1>Git-style UI state, diffed and merged in the browser.</h1>
          <p class="lede">
            Each branch is a timeline of UI JSON. Edit it, snapshot it, merge it, rebase it,
            and restore older states when experiments go sideways.
          </p>
        </div>
        <div class="hero__meta">
          <div class="stat">
            <span>Current branch</span>
            <strong>${escapeHtml(arena.currentBranch)}</strong>
          </div>
          <div class="stat">
            <span>Snapshots</span>
            <strong>${currentBranch.history.length}</strong>
          </div>
          <div class="stat">
            <span>Conflicts</span>
            <strong>${arena.mergePreview?.conflicts.length ?? 0}</strong>
          </div>
        </div>
      </section>

      <section class="notice-bar">
        <span>Latest action</span>
        <strong>${escapeHtml(arena.lastNotice)}</strong>
      </section>

      <section class="grid">
        <article class="panel">
          <div class="panel__header">
            <h2>Branches</h2>
            <button data-action="reset-demo" class="ghost">Reset demo</button>
          </div>
          <p class="rules-copy">
            Allowed prefixes: ${escapeHtml(rules.allowedPrefixes.join(", "))}. Max ${rules.maxBranchCommits}
            commits per branch. Divergence warning at ${rules.divergenceThreshold} commits. Main is merge-only.
          </p>
          <div class="inline-form">
            <input id="branch-name" type="text" placeholder="feature/dark-mode" />
            <button data-action="create-branch">Create branch</button>
          </div>
          <div class="branch-list">${renderBranches(arena)}</div>
        </article>

        <article class="panel">
          <div class="panel__header">
            <h2>State Editor</h2>
            <span>${escapeHtml(currentBranch.name)}</span>
          </div>
          <div class="form-grid">
            <label>
              Theme
              <select id="theme-mode">
                ${["light", "dark", "sunrise"]
                  .map(
                    (mode) => `
                      <option value="${mode}" ${
                        currentBranch.state.theme.mode === mode ? "selected" : ""
                      }>
                        ${mode}
                      </option>
                    `
                  )
                  .join("")}
              </select>
            </label>
            <label>
              Layout
              <select id="layout-mode">
                ${["kanban", "stack", "focus"]
                  .map(
                    (layout) => `
                      <option value="${layout}" ${
                        currentBranch.state.layout === layout ? "selected" : ""
                      }>
                        ${layout}
                      </option>
                    `
                  )
                  .join("")}
              </select>
            </label>
            <label>
              Accent
              <input id="accent-color" type="color" value="${escapeHtml(
                currentBranch.state.theme.accent
              )}" />
            </label>
          </div>

          <div class="widget-grid">
            ${Object.entries(currentBranch.state.widgets)
              .map(
                ([widgetName, enabled]) => `
                  <label class="toggle-card">
                    <input
                      type="checkbox"
                      data-action="toggle-widget"
                      data-widget="${escapeHtml(widgetName)}"
                      ${enabled ? "checked" : ""}
                    />
                    <span>${escapeHtml(widgetName)}</span>
                  </label>
                `
              )
              .join("")}
          </div>

          <div class="tasks-panel">
            <div class="inline-form">
              <input id="task-title" type="text" placeholder="Add a task to this branch" />
              <button data-action="add-task">Add task</button>
            </div>
            <ul class="task-list">${renderTasks(currentBranch.state.tasks)}</ul>
          </div>

          <div class="state-preview">
            <h3>Current state JSON</h3>
            <pre>${pretty(currentBranch.state)}</pre>
          </div>
        </article>

        <article class="panel">
          <div class="panel__header">
            <h2>Merge Arena</h2>
            <span>Conflict practice</span>
          </div>
          <div class="merge-controls">
            <label>
              Source
              <select id="merge-source">${branchOptions(mergeSource)}</select>
            </label>
            <label>
              Target
              <select id="merge-target">${branchOptions(mergeTarget)}</select>
            </label>
            <button data-action="preview-merge">Preview merge</button>
          </div>
          <div class="merge-preview">${renderConflicts(arena.mergePreview)}</div>
        </article>

        <article class="panel">
          <div class="panel__header">
            <h2>Rebase + Diff</h2>
            <span>Replay changes</span>
          </div>
          <div class="merge-controls">
            <label>
              Branch
              <select id="rebase-branch">${branchOptions(arena.currentBranch)}</select>
            </label>
            <label>
              Onto
              <select id="rebase-target">${branchOptions("main")}</select>
            </label>
            <button data-action="run-rebase">Rebase</button>
          </div>
          <div class="merge-controls diff-controls">
            <label>
              Left
              <select id="diff-left">${branchOptions(diffLeft)}</select>
            </label>
            <label>
              Right
              <select id="diff-right">${branchOptions(diffRight)}</select>
            </label>
            <button data-action="run-diff" class="ghost">Compare</button>
          </div>
          <div class="diff-list">${renderDiff(arena.activeDiff)}</div>
        </article>

        <article class="panel">
          <div class="panel__header">
            <h2>Timeline View</h2>
            <span>History debugging</span>
          </div>
          <div class="history-list">${renderHistory(currentBranch)}</div>
        </article>

        <article class="panel panel--wide">
          <div class="panel__header">
            <h2>Mandatory Scenarios</h2>
            <span>Practice flows from the brief</span>
          </div>
          <div class="scenario-grid">
            <button data-action="run-scenario" data-scenario="1">1. Feature Branch</button>
            <button data-action="run-scenario" data-scenario="2">2. Conflict Simulation</button>
            <button data-action="run-scenario" data-scenario="3">3. Rebase</button>
            <button data-action="run-scenario" data-scenario="4">4. Bad Merge Recovery</button>
            <button data-action="run-scenario" data-scenario="5">5. Multi-Branch Work</button>
          </div>
        </article>
      </section>
    </main>
  `;
}

function runDiff(left, right) {
  const leftBranch = getBranch(left);
  const rightBranch = getBranch(right);
  const changes = compare(leftBranch.state, rightBranch.state);

  setActiveDiff({
    left,
    right,
    changes,
  });

  updateNotice(`Compared "${left}" to "${right}" and found ${changes.length} changes.`);
}

function finalizeMerge() {
  const arena = getState();
  const preview = arena.mergePreview;

  if (!preview) {
    throw new Error("No merge preview is active.");
  }

  const resolutions = Object.fromEntries(
    preview.conflicts.map((conflict) => [conflict.path, conflict.resolution]).filter(
      ([, resolution]) => Boolean(resolution)
    )
  );
  const { state: mergedState, unresolved } = resolveConflicts(preview, resolutions);

  if (unresolved.length) {
    throw new Error("Resolve all conflicts before finalizing the merge.");
  }

  replaceBranchState(
    preview.targetName,
    mergedState,
    `Merged ${preview.sourceName} into ${preview.targetName}`,
    {
      kind: "merge",
      from: preview.sourceName,
      conflicts: preview.conflicts.length,
    }
  );

  switchBranch(preview.targetName);
  clearMergePreview();
  runDiff(preview.targetName, preview.sourceName);
}

function safeRun(action) {
  try {
    action();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    updateNotice(message);
    window.alert(message);
  }
}

function scenarioOne() {
  if (!getState().branches["feature/dark-mode"]) {
    createBranch("feature/dark-mode", "main");
  }

  switchBranch("feature/dark-mode");
  updateCurrentBranch((draft) => {
    draft.theme.mode = "dark";
    draft.theme.accent = "#0f172a";
    draft.tasks.push({
      id: `task-${Date.now()}`,
      title: "Dark mode review checklist",
      done: false,
    });
  }, "Prepared dark mode feature");

  const preview = merge("feature/dark-mode", "main");
  setMergePreview(preview);
  finalizeMerge();
}

function scenarioTwo() {
  const arena = getState();

  if (!arena.branches["fix/theme-dark"]) {
    createBranch("fix/theme-dark", "main");
  }

  if (!arena.branches["fix/theme-light"]) {
    createBranch("fix/theme-light", "main");
  }

  switchBranch("fix/theme-dark");
  updateCurrentBranch((draft) => {
    draft.theme.mode = "dark";
  }, "Theme changed to dark");

  switchBranch("fix/theme-light");
  updateCurrentBranch((draft) => {
    draft.theme.mode = "light";
    draft.theme.accent = "#f59e0b";
  }, "Theme changed to light");

  setMergePreview(merge("fix/theme-light", "fix/theme-dark"));
  switchBranch("fix/theme-dark");
  updateNotice("Conflict scenario ready. Resolve the theme conflict manually.");
}

function scenarioThree() {
  if (!getState().branches["feature/rebase-lab"]) {
    createBranch("feature/rebase-lab", "main");
  }

  if (!getState().branches["hotfix/main-update"]) {
    createBranch("hotfix/main-update", "main");
  }

  switchBranch("feature/rebase-lab");
  updateCurrentBranch((draft) => {
    draft.layout = "focus";
    draft.widgets.inspector = true;
  }, "Feature branch diverged");

  switchBranch("hotfix/main-update");
  updateCurrentBranch((draft) => {
    draft.tasks.push({
      id: `task-${Date.now()}`,
      title: "Main branch hotfix",
      done: false,
    });
  }, "Prepared hotfix update");

  setMergePreview(merge("hotfix/main-update", "main"));
  finalizeMerge();

  rebase("feature/rebase-lab", "main");
  switchBranch("feature/rebase-lab");
  runDiff("main", "feature/rebase-lab");
}

function scenarioFour() {
  const before = getBranch("main").history.at(-1)?.id;

  if (!getState().branches["fix/bad-merge"]) {
    createBranch("fix/bad-merge", "main");
  }

  switchBranch("fix/bad-merge");
  updateCurrentBranch((draft) => {
    draft.layout = "stack";
    draft.widgets.navbar = false;
    draft.widgets.sidebar = false;
  }, "Introduced risky merge changes");

  const preview = merge("fix/bad-merge", "main");
  setMergePreview(preview);
  finalizeMerge();

  if (before) {
    restoreSnapshot("main", before);
  }
}

function scenarioFive() {
  if (!getState().branches["feature/navbar"]) {
    createBranch("feature/navbar", "main");
  }

  if (!getState().branches["feature/sidebar"]) {
    createBranch("feature/sidebar", "main");
  }

  switchBranch("feature/navbar");
  updateCurrentBranch((draft) => {
    draft.widgets.navbar = true;
    draft.tasks.push({
      id: `task-${Date.now()}`,
      title: "Navbar polish",
      done: false,
    });
  }, "Refined navbar branch");

  switchBranch("feature/sidebar");
  updateCurrentBranch((draft) => {
    draft.widgets.sidebar = true;
    draft.widgets.inspector = true;
  }, "Extended sidebar branch");

  setMergePreview(merge("feature/navbar", "main"));
  finalizeMerge();
  setMergePreview(merge("feature/sidebar", "main"));
  finalizeMerge();
}

function runScenario(id) {
  const handlers = {
    "1": scenarioOne,
    "2": scenarioTwo,
    "3": scenarioThree,
    "4": scenarioFour,
    "5": scenarioFive,
  };

  const handler = handlers[id];

  if (!handler) {
    throw new Error(`Unknown scenario "${id}".`);
  }

  handler();
}

function handleClick(event, root) {
  const target = event.target.closest("[data-action]");

  if (!target) {
    return;
  }

  const action = target.dataset.action;

  safeRun(() => {
    if (action === "create-branch") {
      const input = root.querySelector("#branch-name");
      createBranch(input.value, getState().currentBranch);
      input.value = "";
      return;
    }

    if (action === "switch-branch") {
      switchBranch(target.dataset.branch);
      return;
    }

    if (action === "delete-branch") {
      deleteBranch(target.dataset.branch);
      return;
    }

    if (action === "add-task") {
      const input = root.querySelector("#task-title");
      const title = input.value.trim();

      if (!title) {
        throw new Error("Task title cannot be empty.");
      }

      updateCurrentBranch((draft) => {
        draft.tasks.push({
          id: `task-${Date.now()}`,
          title,
          done: false,
        });
      }, `Added task "${title}"`);

      input.value = "";
      return;
    }

    if (action === "toggle-task") {
      const taskId = target.dataset.taskId;
      updateCurrentBranch((draft) => {
        const task = draft.tasks.find((entry) => entry.id === taskId);

        if (!task) {
          throw new Error("Task not found.");
        }

        task.done = !task.done;
      }, `Toggled task "${taskId}"`);
      return;
    }

    if (action === "remove-task") {
      const taskId = target.dataset.taskId;
      updateCurrentBranch((draft) => {
        draft.tasks = draft.tasks.filter((entry) => entry.id !== taskId);
      }, `Removed task "${taskId}"`);
      return;
    }

    if (action === "toggle-widget") {
      const widget = target.dataset.widget;
      updateCurrentBranch((draft) => {
        draft.widgets[widget] = !draft.widgets[widget];
      }, `Toggled widget "${widget}"`);
      return;
    }

    if (action === "preview-merge") {
      const source = root.querySelector("#merge-source").value;
      const destination = root.querySelector("#merge-target").value;

      if (source === destination) {
        throw new Error("Choose two different branches for merge preview.");
      }

      setMergePreview(merge(source, destination));
      updateNotice(`Previewing merge from "${source}" into "${destination}".`);
      return;
    }

    if (action === "resolve-conflict") {
      updateConflictResolution(target.dataset.path, {
        strategy: target.dataset.strategy,
      });
      return;
    }

    if (action === "prompt-manual-resolution") {
      const suggestion = target.dataset.incoming;
      const input = window.prompt(
        `Provide JSON for ${target.dataset.path}`,
        suggestion
      );

      if (input === null) {
        return;
      }

      updateConflictResolution(target.dataset.path, {
        strategy: "manual",
        manualValue: JSON.parse(input),
      });
      return;
    }

    if (action === "finalize-merge") {
      finalizeMerge();
      return;
    }

    if (action === "cancel-merge") {
      clearMergePreview();
      updateNotice("Cancelled merge preview.");
      return;
    }

    if (action === "run-rebase") {
      const branchName = root.querySelector("#rebase-branch").value;
      const ontoBranch = root.querySelector("#rebase-target").value;
      rebase(branchName, ontoBranch);
      return;
    }

    if (action === "run-diff") {
      runDiff(
        root.querySelector("#diff-left").value,
        root.querySelector("#diff-right").value
      );
      return;
    }

    if (action === "restore-history") {
      restoreSnapshot(target.dataset.branch, target.dataset.commitId);
      return;
    }

    if (action === "run-scenario") {
      runScenario(target.dataset.scenario);
      return;
    }

    if (action === "reset-demo") {
      resetStore();
    }
  });
}

function handleChange(event) {
  const target = event.target;

  safeRun(() => {
    if (target.id === "theme-mode") {
      updateCurrentBranch((draft) => {
        draft.theme.mode = target.value;
      }, `Theme switched to ${target.value}`);
      return;
    }

    if (target.id === "layout-mode") {
      updateCurrentBranch((draft) => {
        draft.layout = target.value;
      }, `Layout switched to ${target.value}`);
      return;
    }

    if (target.id === "accent-color") {
      updateCurrentBranch((draft) => {
        draft.theme.accent = target.value;
      }, `Accent updated to ${target.value}`);
    }
  });
}

export function mountArena(root) {
  if (!root.dataset.bound) {
    root.addEventListener("click", (event) => handleClick(event, root));
    root.addEventListener("change", handleChange);
    root.dataset.bound = "true";
  }

  subscribe(() => render(root));
  render(root);
}
