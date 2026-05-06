import { updateBranch, updateNotice } from "../state/store.js";
import { compare, applyChange } from "../utils/diff.js";
import { getBranch, replaceBranchState } from "./branchManager.js";

export function rebase(branchName, ontoBranchName) {
  if (branchName === ontoBranchName) {
    throw new Error("A branch cannot be rebased onto itself.");
  }

  const branch = getBranch(branchName);
  const ontoBranch = getBranch(ontoBranchName);
  const changes = compare(branch.baseSnapshot, branch.state);

  const rebasedState = changes.reduce(
    (draft, change) => applyChange(draft, change),
    ontoBranch.state
  );

  replaceBranchState(
    branchName,
    rebasedState,
    `Rebased onto ${ontoBranchName}`,
    {
      kind: "rebase",
      ontoBranch: ontoBranchName,
      replayedChanges: changes.length,
    }
  );

  updateBranch(branchName, (current) => ({
    ...current,
    parentBranch: ontoBranchName,
    baseSnapshot: ontoBranch.state,
  }));

  updateNotice(
    `Rebased "${branchName}" onto "${ontoBranchName}" with ${changes.length} replayed changes.`
  );

  return {
    rebasedState,
    replayedChanges: changes,
  };
}
