import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const args = {
    pattern: "branch.txt",
    recursive: true,
    dryRun: false,
    confirm: false,
    statePath: "branch-txt-runner-state.json",
    logsDir: "logs/branch-txt-runner",
    allowUnsafe: false,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--pattern") args.pattern = argv[++i];
    else if (a === "--no-recursive") args.recursive = false;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--confirm") args.confirm = true;
    else if (a === "--state") args.statePath = argv[++i];
    else if (a === "--logs") args.logsDir = argv[++i];
    else if (a === "--allow-unsafe") args.allowUnsafe = true;
    else if (a === "--help" || a === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }

  return args;
}

function printHelp() {
  console.log(`branch-txt-runner.mjs

Scans for instruction files (default: branch.txt), extracts git commands,
executes them in order with progress tracking.

Usage:
  node scripts/branch-txt-runner.mjs [--pattern branch.txt] [--dry-run] [--confirm]

Flags:
  --pattern <fileName>    filename to match (default: branch.txt)
  --no-recursive          do not scan subdirectories
  --dry-run               show what would run, but do not execute
  --confirm               actually execute commands (required unless --dry-run)
  --state <jsonPath>      progress state file (default: branch-txt-runner-state.json)
  --logs <dir>            logs directory (default: logs/branch-txt-runner)
  --allow-unsafe          allow destructive commands (disabled by default)
  -h, --help              show help
`);
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function walk(dir) {
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function findInstructionFiles({ pattern, recursive }) {
  const candidates = recursive
    ? walk(REPO_ROOT)
    : fs.readdirSync(REPO_ROOT).map((n) => path.join(REPO_ROOT, n));

  return candidates
    .filter((p) => path.basename(p) === pattern)
    .filter((p) => fs.statSync(p).isFile());
}

function stripBom(s) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function sha1(s) {
  return crypto.createHash("sha1").update(s).digest("hex");
}

/**
 * Parser:
 * - accepts any line that starts with `git ` as a command
 * - ignores comments starting with #
 * - supports optional progress markers:
 *     # PROGRESS: <id>
 *   (if present, it becomes the checkpoint id for subsequent git commands)
 */
function extractGitCommands(text) {
  const lines = stripBom(text).split(/\r?\n/);
  const commands = [];
  let currentProgressId = null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const raw = lines[idx];
    const line = raw.trim();

    if (!line) continue;

    if (line.startsWith("#")) {
      const m = line.match(/^#\s*PROGRESS:\s*(.+)$/i);
      if (m) currentProgressId = m[1].trim();
      continue;
    }

    if (line.startsWith("git ")) {
      commands.push({
        idx: idx + 1,
        progressId: currentProgressId,
        cmd: line.replace(/^git\s+/, ""),
        fullLine: raw,
      });
    }
  }

  return commands;
}

function loadState(statePath) {
  const abs = path.isAbsolute(statePath)
    ? statePath
    : path.join(REPO_ROOT, statePath);

  if (!fs.existsSync(abs)) {
    return { files: {} };
  }

  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

function saveState(statePath, state) {
  const abs = path.isAbsolute(statePath)
    ? statePath
    : path.join(REPO_ROOT, statePath);

  fs.writeFileSync(abs, JSON.stringify(state, null, 2), "utf8");
}

function logLine(log, s) {
  const line = `[${new Date().toISOString()}] ${s}`;
  log.write(line + "\n");
  console.log(line);
}

const gitAllowList = [
  "checkout",
  "switch",
  "merge",
  "rebase",
  "commit",
  "add",
  "rm",
  "status",
  "log",
  "fetch",
  "pull",
  "push",
  "diff",
  "show",
  "branch",
];

function parseGitSubcommand(fullCmd) {
  const trimmed = fullCmd.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/\s+/);
  return parts[0];
}

function isCommandAllowed({ fullCmd, allowUnsafe }) {
  const sub = parseGitSubcommand(fullCmd);
  if (!sub) return false;

  if (!allowUnsafe) {
    const blocked = [
      "reset",
      "clean",
      "reflog",
      "rebase --abort",
      "rebase --continue",
    ];
    if (blocked.some((b) => fullCmd.includes(b))) return false;
  }

  return gitAllowList.includes(sub);
}

function runGit(fullGitCmd, { dryRun, confirm, log, allowUnsafe }) {
  if (dryRun) {
    logLine(log, `DRY-RUN: git ${fullGitCmd}`);
    return Promise.resolve({ skipped: true, code: 0 });
  }

  if (!confirm) {
    throw new Error(
      `Refusing to execute git commands without --confirm. Would run: git ${fullGitCmd}`
    );
  }

  if (!isCommandAllowed({ fullCmd: fullGitCmd, allowUnsafe })) {
    throw new Error(
      `Blocked git command by allowlist policy: git ${fullGitCmd}`
    );
  }

  logLine(log, `EXEC: git ${fullGitCmd}`);

  return new Promise((resolve, reject) => {
    const child = spawn(
      "git",
      fullGitCmd.split(/\s+/),
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );

    child.stdout.on("data", (d) => {
      process.stdout.write(d);
      log.write(d);
    });
    child.stderr.on("data", (d) => {
      process.stderr.write(d);
      log.write(d);
    });

    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code === 0) resolve({ skipped: false, code });
      else reject(new Error(`Command failed with code ${code}: git ${fullGitCmd}`));
    });
  });
}

const args = parseArgs(process.argv);

ensureDir(path.join(REPO_ROOT, args.logsDir));
const logFile = path.join(
  REPO_ROOT,
  args.logsDir,
  `run-${Date.now()}.log`
);
const log = fs.createWriteStream(logFile, { flags: "a" });

async function main() {
  logLine(
    log,
    `Starting. dryRun=${args.dryRun} confirm=${args.confirm} pattern=${args.pattern} recursive=${args.recursive}`
  );

  const files = findInstructionFiles({ pattern: args.pattern, recursive: args.recursive });

  if (!files.length) {
    logLine(log, `No instruction files found matching '${args.pattern}'. Nothing to do.`);
    return;
  }

  const state = loadState(args.statePath);

  let processed = 0;

  for (const file of files) {
    processed += 1;
    const rel = path.relative(REPO_ROOT, file);
    logLine(log, `\n=== Processing: ${rel} ===`);

    const text = readText(file);
    const commands = extractGitCommands(text);

    const fileKey = rel;
    if (!state.files[fileKey]) {
      state.files[fileKey] = {
        lastCommandHash: null,
        lastProgressId: null,
        executed: [],
      };
    }

    const fileState = state.files[fileKey];

    if (!commands.length) {
      logLine(log, `No git commands found in ${rel}.`);
      continue;
    }

    // Determine resume point.
    let startIdx = 0;
    if (fileState.lastCommandHash) {
      const i = commands.findIndex(
        (c) => sha1(c.fullLine) === fileState.lastCommandHash
      );
      if (i >= 0) startIdx = i + 1;
    }

    logLine(
      log,
      `Found ${commands.length} git command(s). Resuming at index ${startIdx + 1}.`
    );

    for (let i = startIdx; i < commands.length; i += 1) {
      const c = commands[i];
      const cmdHash = sha1(c.fullLine);

      logLine(
        log,
        `Step ${i + 1}/${commands.length} (line ${c.idx}) progressId=${c.progressId ?? "(none)"}`
      );

      await runGit(c.cmd, {
        dryRun: args.dryRun,
        confirm: args.confirm,
        log,
        allowUnsafe: args.allowUnsafe,
      });

      // Update progress after successful run (or dry-run).
      fileState.lastCommandHash = cmdHash;
      fileState.lastProgressId = c.progressId ?? null;
      fileState.executed.push({
        at: new Date().toISOString(),
        line: c.idx,
        progressId: c.progressId ?? null,
        cmd: c.cmd,
        cmdHash,
      });

      saveState(args.statePath, state);
    }

    logLine(log, `Completed ${rel}.`);
  }

  logLine(log, `Done. Processed ${processed} file(s).`);
}

main()
  .then(() => logLine(log, "Exiting successfully."))
  .catch((err) => {
    logLine(log, `ERROR: ${err?.stack ?? String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => log.end());

