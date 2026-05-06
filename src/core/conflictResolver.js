import { deepClone } from "../state/store.js";

function setValueAtPath(target, segments, value) {
  if (!segments.length) {
    return deepClone(value);
  }

  const nextState = deepClone(target);
  let cursor = nextState;

  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];

    if (
      typeof cursor[segment] === "undefined" ||
      cursor[segment] === null ||
      typeof cursor[segment] !== "object"
    ) {
      cursor[segment] = {};
    }

    cursor = cursor[segment];
  }

  cursor[segments[segments.length - 1]] = deepClone(value);
  return nextState;
}

export function resolve(conflict, strategy, manualValue) {
  if (strategy === "accept_current") {
    return deepClone(conflict.currentValue);
  }

  if (strategy === "accept_incoming") {
    return deepClone(conflict.incomingValue);
  }

  if (strategy === "manual") {
    return deepClone(manualValue);
  }

  throw new Error(`Unknown conflict strategy "${strategy}".`);
}

export function resolveConflicts(mergeResult, resolutions) {
  let nextState = deepClone(mergeResult.mergedState);
  const unresolved = [];

  for (const conflict of mergeResult.conflicts) {
    const resolution = resolutions[conflict.path];

    if (!resolution) {
      unresolved.push(conflict);
      continue;
    }

    nextState = setValueAtPath(
      nextState,
      conflict.segments,
      resolve(conflict, resolution.strategy, resolution.manualValue)
    );
  }

  return {
    state: nextState,
    unresolved,
  };
}
