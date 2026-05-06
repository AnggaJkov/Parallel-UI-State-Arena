import { deepClone } from "../state/store.js";

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

export function formatPath(segments) {
  return segments.length ? segments.join(".") : "(root)";
}

export function compare(oldState, newState, path = []) {
  if (JSON.stringify(oldState) === JSON.stringify(newState)) {
    return [];
  }

  if (!isPlainObject(oldState) || !isPlainObject(newState)) {
    return [
      {
        path: formatPath(path),
        segments: path,
        type:
          typeof oldState === "undefined"
            ? "added"
            : typeof newState === "undefined"
              ? "removed"
              : "changed",
        before: deepClone(oldState),
        after: deepClone(newState),
      },
    ];
  }

  const keys = new Set([
    ...Object.keys(oldState ?? {}),
    ...Object.keys(newState ?? {}),
  ]);

  return Array.from(keys).flatMap((key) =>
    compare(oldState?.[key], newState?.[key], [...path, key])
  );
}

export function applyChange(baseState, change) {
  const nextState = deepClone(baseState);

  if (!change.segments.length) {
    return deepClone(change.after);
  }

  let cursor = nextState;

  for (let index = 0; index < change.segments.length - 1; index += 1) {
    const segment = change.segments[index];

    if (
      typeof cursor[segment] === "undefined" ||
      cursor[segment] === null ||
      typeof cursor[segment] !== "object"
    ) {
      cursor[segment] = {};
    }

    cursor = cursor[segment];
  }

  const lastSegment = change.segments[change.segments.length - 1];

  if (change.type === "removed") {
    delete cursor[lastSegment];
  } else {
    cursor[lastSegment] = deepClone(change.after);
  }

  return nextState;
}
