import { randomUUID } from "node:crypto";
import { mkdir, open as openFile, readFile, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { projectWorkVisibility } from "./work-visibility.mjs";

function freeze(value) {
  return Object.freeze(value);
}

function clone(value) {
  return value == null ? value : structuredClone(value);
}

// SQLite provides an OS-backed, crash-released lock on a persistent sidecar.
// The journal stays JSON, preserving existing recovery/readback compatibility.
// Never remove or replace the sidecar while any worker can access the journal.
// This is a cooperative lock for a local filesystem, not a distributed lock.
const LOCK_TIMEOUT_MS = 30_000;
async function withJournalLock(filePath, run) {
  await mkdir(dirname(filePath), { recursive: true });
  const canonicalPath = join(await realpath(dirname(filePath)), basename(filePath));
  const lockPath = `${canonicalPath}.lock.sqlite`;
  const deadline = performance.now() + LOCK_TIMEOUT_MS;
  let db;
  let locked = false;
  try {
    while (!locked) {
      try {
        db ??= new DatabaseSync(lockPath, { timeout: 0 });
        db.exec("BEGIN IMMEDIATE");
        locked = true;
      } catch (error) {
        // The low byte of a SQLite extended result code is its primary code.
        if (![5, 6].includes(error.errcode & 255)) throw error;
        if (performance.now() >= deadline) {
          throw Object.assign(new Error("workless journal lock timeout", { cause: error }), {
            code: "WORK_JOURNAL_LOCK_TIMEOUT",
          });
        }
        await sleep(10 + Math.floor(Math.random() * 25));
      }
    }
    return await run(canonicalPath);
  } finally {
    // No SQL state changes: close rolls back the empty transaction and releases
    // the lock (also released if this process is terminated).
    db?.close();
  }
}

export function createFileWorkJournal(path) {
  if (!path) throw new TypeError("file work journal requires a path");

  const filePath = resolve(path);
  let mutationQueue = Promise.resolve();

  async function readState(statePath = filePath) {
    try {
      const parsed = JSON.parse(await readFile(statePath, "utf8"));
      // JSON drops named properties on arrays. Accepting [] here would let
      // open() acknowledge a job ID whose record disappears during write.
      if (
        parsed?.schema !== "mondayid.workless-journal.v1" ||
        parsed.jobs === null || typeof parsed.jobs !== "object" || Array.isArray(parsed.jobs) ||
        !Number.isSafeInteger(parsed.revision) || parsed.revision < 0
      ) {
        throw new Error("invalid Workless journal schema");
      }
      return parsed;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return { schema: "mondayid.workless-journal.v1", revision: 0, jobs: {} };
    }
  }

  async function writeState(statePath, state) {
    const temporary = `${statePath}.${process.pid}.${randomUUID()}.tmp`;
    let file;
    try {
      file = await openFile(temporary, "wx", 0o600);
      await file.writeFile(`${JSON.stringify(state, null, 2)}\n`, "utf8");
      await file.sync();
      await file.close();
      file = null;
      await rename(temporary, statePath);
      // Sync the directory entry as well as file data where Node supports it.
      // A Windows directory cannot be opened using Node's standard file API.
      if (process.platform !== "win32") {
        const directory = await openFile(dirname(statePath), "r");
        try {
          await directory.sync();
        } finally {
          await directory.close();
        }
      }
    } finally {
      await file?.close();
      await unlink(temporary).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }

  function mutate(mutator) {
    const operation = mutationQueue.then(() => withJournalLock(filePath, async (statePath) => {
      const state = await readState(statePath);
      if (state.revision === Number.MAX_SAFE_INTEGER) {
        throw new RangeError("Workless journal revision exhausted");
      }
      const result = await mutator(state);
      state.revision += 1;
      await writeState(statePath, state);
      return result;
    }));
    mutationQueue = operation.catch(() => {});
    return operation;
  }

  async function open(task) {
    return mutate((state) => {
      const jobId = `workless:${randomUUID()}`;
      state.jobs[jobId] = {
        jobId,
        status: "running",
        originalTask: clone(task),
        activeTask: clone(task),
        events: [],
        steering: [],
        result: null,
      };
      return jobId;
    });
  }

  async function append(jobId, event) {
    return mutate((state) => {
      const job = state.jobs[jobId];
      if (!job) throw new Error(`unknown workless job: ${jobId}`);
      job.events.push({ ...clone(event), index: job.events.length });
      return job.events.at(-1);
    });
  }

  async function steer(jobId, update) {
    return mutate((state) => {
      const job = state.jobs[jobId];
      if (!job) throw new Error(`unknown workless job: ${jobId}`);
      job.steering.push({ index: job.steering.length, update: clone(update) });
      job.events.push({ index: job.events.length, phase: "steer", update: clone(update) });
      return job.steering.at(-1);
    });
  }

  async function consumeSteering(jobId) {
    return mutate((state) => {
      const job = state.jobs[jobId];
      if (!job) throw new Error(`unknown workless job: ${jobId}`);
      const updates = clone(job.steering);
      job.steering = [];
      return updates;
    });
  }

  async function setActiveTask(jobId, task) {
    return mutate((state) => {
      const job = state.jobs[jobId];
      if (!job) throw new Error(`unknown workless job: ${jobId}`);
      job.activeTask = clone(task);
      return clone(job.activeTask);
    });
  }

  async function close(jobId, status, result) {
    return mutate((state) => {
      const job = state.jobs[jobId];
      if (!job) throw new Error(`unknown workless job: ${jobId}`);
      job.status = status;
      job.result = clone(result);
      job.events.push({ index: job.events.length, phase: "close", status });
      return clone(job);
    });
  }

  async function read(jobId) {
    await mutationQueue;
    const state = await readState();
    const job = state.jobs[jobId];
    if (!job) return null;
    return freeze(clone(job));
  }

  // Safe projection for a future owner-authenticated UI; no raw task content or provider secrets.
  async function activity(jobId, options = {}) {
    const job = await read(jobId);
    return projectWorkVisibility(job, options);
  }

  async function snapshot() {
    await mutationQueue;
    return freeze(clone(await readState()));
  }

  return freeze({
    path,
    durable: true,
    open,
    append,
    steer,
    consumeSteering,
    setActiveTask,
    close,
    read,
    activity,
    snapshot,
  });
}
