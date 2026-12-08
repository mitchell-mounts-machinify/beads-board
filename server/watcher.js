import fs from 'node:fs';
import path from 'node:path';
import { resolveWorkspaceDatabase } from './db.js';
import { debug } from './logging.js';

/**
 * Watch the resolved workspace database target and invoke a callback after a
 * debounce window.
 *
 * For SQLite workspaces this watches the DB file's parent directory and filters
 * by file name. For non-SQLite backends (for example Dolt), this watches the
 * workspace `.beads` directory, and additionally polls the contents of Dolt's
 * `noms/manifest` files: Dolt writes several levels below `.beads`, and it
 * touches the manifest's mtime even on reads, but the manifest's contents (the
 * root hash) change only on writes.
 *
 * @param {string} root_dir - Project root directory (starting point for resolution).
 * @param {() => void} onChange - Called when changes are detected.
 * @param {{ debounce_ms?: number, cooldown_ms?: number, explicit_db?: string, poll_ms?: number }} [options]
 * @returns {{ close: () => void, rebind: (opts?: { root_dir?: string, explicit_db?: string }) => void, path: string }}
 */
export function watchDb(root_dir, onChange, options = {}) {
  const debounce_ms = options.debounce_ms ?? 250;
  const cooldown_ms = options.cooldown_ms ?? 1000;
  const log = debug('watcher');

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {fs.FSWatcher | undefined} */
  let watcher;
  let cooldown_until = 0;
  let current_path = '';
  let current_dir = '';
  let current_file = '';
  const poll_ms = options.poll_ms ?? 1000;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let poll_timer;

  /**
   * Poll Dolt manifest contents under `dir` and schedule on change.
   *
   * @param {string} dir
   */
  const startManifestPoll = (dir) => {
    stopManifestPoll();
    let manifests = findDoltManifests(dir);
    let last = readAll(manifests);
    poll_timer = setInterval(() => {
      if (manifests.length === 0) {
        manifests = findDoltManifests(dir);
      }
      const next = readAll(manifests);
      if (next !== last) {
        last = next;
        log('dolt manifest changed under %s', dir);
        schedule();
      }
    }, poll_ms);
    poll_timer.unref();
  };

  const stopManifestPoll = () => {
    if (poll_timer) {
      clearInterval(poll_timer);
      poll_timer = undefined;
    }
  };

  /**
   * Schedule the debounced onChange callback.
   */
  const schedule = () => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      onChange();
      cooldown_until = Date.now() + cooldown_ms;
    }, debounce_ms);
    timer.unref();
  };

  /**
   * Attach a watcher to the directory containing the resolved DB path.
   *
   * @param {string} base_dir
   * @param {string | undefined} explicit_db
   */
  const bind = (base_dir, explicit_db) => {
    const resolved = resolveWorkspaceDatabase({ cwd: base_dir, explicit_db });
    current_path = resolved.path;
    stopManifestPoll();
    if (pathIsDirectory(current_path)) {
      current_dir = current_path;
      current_file = '';
      startManifestPoll(current_dir);
    } else {
      current_dir = path.dirname(current_path);
      current_file = path.basename(current_path);
    }
    if (!resolved.exists) {
      log(
        'resolved workspace database missing: %s – Hint: set --db, export BEADS_DB, or run `bd init` in your workspace.',
        current_path
      );
    }

    // (Re)create watcher
    try {
      watcher = fs.watch(
        current_dir,
        { persistent: true },
        (event_type, filename) => {
          if (current_file && filename && String(filename) !== current_file) {
            return;
          }
          if (event_type === 'change' || event_type === 'rename') {
            if (Date.now() < cooldown_until) {
              return;
            }
            log('fs %s %s', event_type, filename || '');
            schedule();
          }
        }
      );
    } catch (err) {
      log('unable to watch directory %s %o', current_dir, err);
    }
  };

  // initial bind
  bind(root_dir, options.explicit_db);

  return {
    get path() {
      return current_path;
    },
    close() {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      stopManifestPoll();
      watcher?.close();
    },
    /**
     * Re-resolve and reattach watcher when root_dir or explicit_db changes.
     *
     * @param {{ root_dir?: string, explicit_db?: string }} [opts]
     */
    rebind(opts = {}) {
      const next_root = opts.root_dir ? String(opts.root_dir) : root_dir;
      const next_explicit = opts.explicit_db ?? options.explicit_db;
      const next_resolved = resolveWorkspaceDatabase({
        cwd: next_root,
        explicit_db: next_explicit
      });
      const next_path = next_resolved.path;
      if (next_path !== current_path) {
        // swap watcher
        watcher?.close();
        cooldown_until = 0;
        bind(next_root, next_explicit);
      }
    }
  };
}

/**
 * Find Dolt `noms/manifest` files at most a few levels below `dir`
 * (e.g. `embeddeddolt/<db>/.dolt/noms/manifest`).
 *
 * @param {string} dir
 * @param {number} [depth]
 * @returns {string[]}
 */
export function findDoltManifests(dir, depth = 4) {
  /** @type {string[]} */
  const out = [];
  /** @type {fs.Dirent[]} */
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === 'manifest' && path.basename(dir) === 'noms') {
      out.push(p);
    } else if (e.isDirectory() && depth > 0) {
      out.push(...findDoltManifests(p, depth - 1));
    }
  }
  return out;
}

/**
 * @param {string[]} files
 */
function readAll(files) {
  return files
    .map((f) => {
      try {
        return fs.readFileSync(f, 'utf8');
      } catch {
        return '';
      }
    })
    .join('\n');
}

/**
 * @param {string} file_path
 */
function pathIsDirectory(file_path) {
  try {
    return fs.statSync(file_path).isDirectory();
  } catch {
    return false;
  }
}
