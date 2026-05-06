import { deepClone } from "../state/store.js";
import { getBranch } from "./branchManager.js";
import { formatPath } from "../utils/diff.js";

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function valuesEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function detectConflicts(currentState, incomingState, baseState, path = []) {
  if (
    typeof currentState === "undefined" ||
    typeof incomingState === "undefined" ||
    valuesEqual(currentState, incomingState)
  ) {
    return [];
  }

  if (isPlainObject(currentState) && isPlainObject(incomingState)) {
    const keys = new Set([
      ...Object.keys(currentState),
      ...Object.keys(incomingState),
      ...Object.keys(baseState ?? {}),
    ]);

    return Array.from(keys).flatMap((key) =>
      detectConflicts(
        currentState[key],
        incomingState[key],
        baseState?.[key],
        [...path, key]
      )
    );
  }

  const currentChanged = !valuesEqual(currentState, baseState);
  const incomingChanged = !valuesEqual(incomingState, baseState);

  if (!(currentChanged && incomingChanged)) {
    return [];
  }

  return [
    {
      path: formatPath(path),
      segments: path,
      currentValue: deepClone(currentState),
      incomingValue: deepClone(incomingState),
    },
  ];
}

function mergeWithoutConflicts(
  currentState,
  incomingState,
  baseState,
  conflictPaths,
  path = []
) {
  if (conflictPaths.has(formatPath(path))) {
    return deepClone(currentState);
  }

  const currentChanged = !valuesEqual(currentState, baseState);
  const incomingChanged = !valuesEqual(incomingState, baseState);

  if (!currentChanged && incomingChanged) {
    return deepClone(incomingState);
  }

  if (currentChanged && !incomingChanged) {
    return deepClone(currentState);
  }

  if (typeof currentState === "undefined") {
    return deepClone(incomingState);
  }

  if (typeof incomingState === "undefined") {
    return deepClone(currentState);
  }

  if (isPlainObject(currentState) && isPlainObject(incomingState)) {
    const keys = new Set([
      ...Object.keys(currentState),
      ...Object.keys(incomingState),
    ]);

    const nextObject = {};

    for (const key of keys) {
      nextObject[key] = mergeWithoutConflicts(
        currentState[key],
        incomingState[key],
        baseState?.[key],
        conflictPaths,
        [...path, key]
      );
    }

    return nextObject;
  }

  return deepClone(incomingState);
}

export function merge(sourceName, targetName) {
  const source = getBranch(sourceName);
  const target = getBranch(targetName);
  const baseState = source.baseSnapshot;
  const conflicts = detectConflicts(target.state, source.state, baseState);
  const conflictPaths = new Set(conflicts.map((conflict) => conflict.path));
  const mergedState = mergeWithoutConflicts(
    target.state,
    source.state,
    baseState,
    conflictPaths
  );

  return {
    sourceName,
    targetName,
    mergedState,
    conflicts,
  };
}
