import { html, render } from 'lit-html';
import { debug } from '../utils/logging.js';

/**
 * @typedef {{ id: string, title?: string, status?: string, issue_type?: string, dependencies?: Array<{ depends_on_id: string, type: string }> }} GraphIssue
 */

const MERMAID_URL = '/vendor/mermaid/mermaid.esm.min.mjs';
const EPICS_CLIENT = 'graph:epics';
const STATUSES = ['open', 'in_progress', 'blocked', 'closed', 'deferred'];

/** Status icons, same as `bd graph`, so status never depends on color. */
const STATUS_ICONS = /** @type {Record<string, string>} */ ({
  open: '○',
  in_progress: '◐',
  blocked: '●',
  closed: '✓',
  deferred: '❄'
});

/**
 * Colors from GitHub Primer's colorblind themes (`@primer/primitives` 11.10,
 * `dark-colorblind` / `light-colorblind`). Status is told apart mainly by
 * lightness, the same in both themes: open is a white-ish (tan in dark mode)
 * box, closed is blacked out, deferred is light purple (Primer's "done"),
 * in progress is solid accent blue with white text, and blocked is an
 * orange-bordered tint. Only the blue/orange pair carries hue (Primer's
 * colorblind stand-ins for green/red). Icons, border weight and dashes repeat
 * the status, so it never relies on color alone.
 */
export const GRAPH_PALETTES = {
  dark: {
    bg: '#0d1117',
    fg: '#f0f6fc',
    fg_muted: '#9198a1',
    border: '#656c76',
    open: { fill: '#e6e1d6', stroke: '#9198a1', text: '#1f2328' },
    in_progress: { fill: '#1f6feb', stroke: '#4493f8', text: '#ffffff' },
    blocked: { fill: '#41281b', stroke: '#bd561d', text: '#f0f6fc' },
    closed: { fill: '#010409', stroke: '#3d444d', text: '#656c76' },
    deferred: { fill: '#d2a8ff', stroke: '#8957e5', text: '#1f2328' },
    external: { fill: 'none', stroke: '#9198a1', text: '#9198a1' }
  },
  light: {
    bg: '#ffffff',
    fg: '#1f2328',
    fg_muted: '#59636e',
    border: '#818b98',
    open: { fill: '#f6f8fa', stroke: '#818b98', text: '#1f2328' },
    in_progress: { fill: '#0969da', stroke: '#0550ae', text: '#ffffff' },
    blocked: { fill: '#fff1e5', stroke: '#bc4c00', text: '#1f2328' },
    closed: { fill: '#25292e', stroke: '#25292e', text: '#9198a1' },
    deferred: { fill: '#ecd8ff', stroke: '#8250df', text: '#1f2328' },
    external: { fill: 'none', stroke: '#59636e', text: '#59636e' }
  }
};

/**
 * @param {typeof GRAPH_PALETTES.dark} p
 */
function classDefs(p) {
  /**
   * @param {'open'|'in_progress'|'blocked'|'closed'|'deferred'|'external'} k
   * @param {string} extra
   */
  const def = (k, extra) =>
    `  classDef ${k} fill:${p[k].fill},stroke:${p[k].stroke},color:${p[k].text},${extra}`;
  return [
    def('open', 'stroke-width:1px'),
    def('in_progress', 'stroke-width:3px'),
    def('blocked', 'stroke-width:3px'),
    def('closed', 'stroke-width:1px'),
    def('deferred', 'stroke-width:1px,stroke-dasharray:5 4'),
    def('external', 'stroke-width:1px,stroke-dasharray:2 3')
  ];
}

/** @type {Promise<any> | null} */
let mermaid_promise = null;

function loadMermaid() {
  if (!mermaid_promise) {
    const url = MERMAID_URL; // non-literal so the bundler leaves it alone
    mermaid_promise = import(url).then((m) => m.default);
  }
  return mermaid_promise;
}

/**
 * Escape text for a quoted Mermaid label.
 *
 * @param {string} s
 */
function esc(s) {
  return String(s)
    .replace(/&/g, '#amp;')
    .replace(/"/g, '#quot;')
    .replace(/</g, '#lt;')
    .replace(/>/g, '#gt;');
}

/**
 * @param {string} s
 * @param {number} n
 */
function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/**
 * Build a Mermaid flowchart for one epic's children. Edges point from the
 * blocker to the blocked issue. Blockers outside the epic appear as dashed
 * nodes. `related` links are dotted lines without arrows.
 *
 * @param {GraphIssue[]} children
 * @param {{ hide_closed: boolean, epic_id: string, theme?: 'dark'|'light' }} opts
 * @returns {{ text: string, node_ids: Map<string, string> }}
 */
export function buildEpicMermaid(children, opts) {
  const visible = children.filter(
    (c) => !(opts.hide_closed && c.status === 'closed')
  );
  const in_epic = new Set(children.map((c) => c.id));
  /** @type {Map<string, string>} issue id -> mermaid node id */
  const node_ids = new Map();
  const lines = ['flowchart LR'];
  /**
   * @param {string} issue_id
   */
  const nodeFor = (issue_id) => {
    let n = node_ids.get(issue_id);
    if (!n) {
      n = `n${node_ids.size}`;
      node_ids.set(issue_id, n);
    }
    return n;
  };

  for (const c of visible) {
    const status = STATUSES.includes(String(c.status))
      ? String(c.status)
      : 'open';
    const title = truncate(String(c.title || ''), 48);
    lines.push(
      `  ${nodeFor(c.id)}["<b>${STATUS_ICONS[status]} ${esc(c.id)}</b><br/>${esc(title)}"]:::${status}`
    );
  }
  const shown = new Set(visible.map((c) => c.id));
  /** @type {Set<string>} */
  const externals = new Set();
  for (const c of visible) {
    for (const d of c.dependencies || []) {
      const from = String(d.depends_on_id || '');
      if (!from || from === opts.epic_id || d.type === 'parent-child') {
        continue;
      }
      if (in_epic.has(from) && !shown.has(from)) {
        continue; // blocker is a hidden (closed) sibling
      }
      if (!in_epic.has(from) && !externals.has(from)) {
        externals.add(from);
        lines.push(`  ${nodeFor(from)}["${esc(from)}"]:::external`);
      }
      if (d.type === 'blocks') {
        lines.push(`  ${nodeFor(from)} --> ${nodeFor(c.id)}`);
      } else if (d.type === 'related' || d.type === 'discovered-from') {
        lines.push(`  ${nodeFor(from)} -.- ${nodeFor(c.id)}`);
      }
    }
  }
  lines.push(...classDefs(GRAPH_PALETTES[opts.theme || 'light']));
  return { text: lines.join('\n'), node_ids };
}

/**
 * Graph view: one epic at a time, its children as a Mermaid dependency graph.
 * Owns two push subscriptions while active: the epic list (`epics`) for the
 * picker and the selected epic's children (`epic-children`).
 *
 * @param {HTMLElement} mount_element
 * @param {(id: string) => void} goto_issue
 * @param {{ getState: () => any }} store
 * @param {{ subscribeList: (client_id: string, spec: { type: string, params?: Record<string, string|number|boolean> }) => Promise<() => Promise<void>> }} subscriptions
 * @param {{ register?: (client_id: string, spec: any) => void, unregister?: (client_id: string) => void, snapshotFor?: (client_id: string) => any[], subscribe?: (fn: (client_id?: string) => void) => () => void }} issue_stores
 */
export function createGraphView(
  mount_element,
  goto_issue,
  store,
  subscriptions,
  issue_stores
) {
  const log = debug('views:graph');
  let active = false;
  let epic_id = '';
  let hide_closed = readPref('hide-closed') === '1';
  /** @type {Map<string, () => Promise<void>>} */
  const unsubs = new Map();
  let render_seq = 0;
  let last_key = '';
  /** @type {Map<string, string>} mermaid node id -> issue id */
  let node_to_issue = new Map();
  let message = '';

  /**
   * @param {string} name
   */
  function readPref(name) {
    try {
      return window.localStorage.getItem(`beads-ui.graph.${name}`) || '';
    } catch {
      return '';
    }
  }

  /**
   * @param {string} name
   * @param {string} value
   */
  function writePref(name, value) {
    try {
      window.localStorage.setItem(`beads-ui.graph.${name}`, value);
    } catch {
      // ignore
    }
  }

  function workspaceKey() {
    const ws = store.getState()?.workspace?.current?.path;
    return `epic:${ws || 'default'}`;
  }

  /**
   * @param {string} id
   */
  function childrenClient(id) {
    return `graph:children:${id}`;
  }

  /**
   * @param {string} client_id
   * @param {{ type: string, params?: Record<string, string> }} spec
   */
  async function sub(client_id, spec) {
    if (unsubs.has(client_id)) {
      return;
    }
    issue_stores.register?.(client_id, spec);
    unsubs.set(client_id, async () => {});
    try {
      const u = await subscriptions.subscribeList(client_id, spec);
      if (unsubs.has(client_id)) {
        unsubs.set(client_id, u);
      } else {
        await u();
      }
    } catch (err) {
      log('subscribe %s failed: %o', client_id, err);
      unsubs.delete(client_id);
    }
  }

  /**
   * @param {string} client_id
   */
  async function unsub(client_id) {
    const u = unsubs.get(client_id);
    unsubs.delete(client_id);
    try {
      issue_stores.unregister?.(client_id);
    } catch {
      // ignore
    }
    if (u) {
      try {
        await u();
      } catch {
        // ignore
      }
    }
  }

  async function unsubAll() {
    await Promise.all(Array.from(unsubs.keys()).map((k) => unsub(k)));
  }

  /** @returns {GraphIssue[]} */
  function epics() {
    return /** @type {GraphIssue[]} */ (
      issue_stores.snapshotFor?.(EPICS_CLIENT) || []
    );
  }

  /** Pick the stored epic, else the first non-closed one. */
  function resolveEpic() {
    const list = epics();
    if (epic_id && list.some((e) => e.id === epic_id)) {
      return;
    }
    const stored = readPref(workspaceKey());
    const pick =
      list.find((e) => e.id === stored) ||
      list.find((e) => e.status !== 'closed') ||
      list[0];
    epic_id = pick ? pick.id : '';
  }

  async function ensureChildrenSub() {
    for (const k of Array.from(unsubs.keys())) {
      if (k.startsWith('graph:children:') && k !== childrenClient(epic_id)) {
        await unsub(k);
      }
    }
    if (active && epic_id) {
      await sub(childrenClient(epic_id), {
        type: 'epic-children',
        params: { id: epic_id }
      });
    }
  }

  /**
   * @param {Event} ev
   */
  function onSelect(ev) {
    epic_id = /** @type {HTMLSelectElement} */ (ev.target).value;
    writePref(workspaceKey(), epic_id);
    last_key = '';
    void ensureChildrenSub();
    doRender();
  }

  /**
   * @param {Event} ev
   */
  function onHideClosed(ev) {
    hide_closed = /** @type {HTMLInputElement} */ (ev.target).checked;
    writePref('hide-closed', hide_closed ? '1' : '0');
    doRender();
  }

  /**
   * @param {MouseEvent} ev
   */
  function onCanvasClick(ev) {
    const el = /** @type {Element | null} */ (ev.target);
    const node = el && el.closest ? el.closest('g.node') : null;
    if (!node) {
      return;
    }
    const m = /flowchart-(n\d+)-\d+$/.exec(node.id || '');
    const issue_id = m ? node_to_issue.get(m[1]) : undefined;
    if (issue_id) {
      goto_issue(issue_id);
    }
  }

  function template() {
    const list = epics();
    const children = epic_id
      ? issue_stores.snapshotFor?.(childrenClient(epic_id)) || []
      : [];
    const closed = children.filter((c) => c.status === 'closed').length;
    return html`
      <div class="graph-toolbar">
        <label class="graph-picker">
          <span class="muted">Epic</span>
          <select
            @change=${onSelect}
            .value=${epic_id}
            ?disabled=${!list.length}
          >
            ${list.map(
              (e) =>
                html`<option value=${e.id} ?selected=${e.id === epic_id}>
                  ${e.id} ·
                  ${e.title || '(no title)'}${e.status === 'closed'
                    ? ' (closed)'
                    : ''}
                </option>`
            )}
          </select>
        </label>
        <label class="graph-toggle">
          <input
            type="checkbox"
            .checked=${hide_closed}
            @change=${onHideClosed}
          />
          Hide closed
        </label>
        <span class="muted mono graph-count"
          >${children.length ? `${closed}/${children.length} closed` : ''}</span
        >
        <span class="graph-legend muted">
          ${STATUSES.map(
            (s) =>
              html`<span class="lg-item"
                ><i class="lg lg-${s}"></i>${STATUS_ICONS[s]}
                ${s.replace('_', ' ')}</span
              >`
          )}
          <span class="lg-item"
            ><i class="lg lg-external"></i>outside epic</span
          >
          <span class="lg-item">→ blocks</span>
        </span>
      </div>
      ${message ? html`<div class="panel__header muted">${message}</div>` : ''}
      <div class="graph-canvas" @click=${onCanvasClick}></div>
    `;
  }

  function doRender() {
    if (!active) {
      return;
    }
    resolveEpic();
    const list = epics();
    const children = /** @type {GraphIssue[]} */ (
      epic_id ? issue_stores.snapshotFor?.(childrenClient(epic_id)) || [] : []
    );
    if (!list.length) {
      message = unsubs.has(EPICS_CLIENT) ? 'No epics in this workspace.' : '';
    } else if (!children.length) {
      message = 'This epic has no child issues (yet).';
    } else {
      message = '';
    }
    render(template(), mount_element);
    void drawGraph(children);
  }

  /**
   * @param {GraphIssue[]} children
   */
  async function drawGraph(children) {
    const canvas = mount_element.querySelector('.graph-canvas');
    if (!canvas) {
      return;
    }
    if (!children.length) {
      canvas.innerHTML = '';
      last_key = '';
      return;
    }
    /** @type {'dark'|'light'} */
    const theme =
      document.documentElement.getAttribute('data-theme') === 'dark' ||
      (document.documentElement.getAttribute('data-theme') !== 'light' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches)
        ? 'dark'
        : 'light';
    const p = GRAPH_PALETTES[theme];
    const { text, node_ids } = buildEpicMermaid(children, {
      hide_closed,
      epic_id,
      theme
    });
    const key = `${theme}\n${text}`;
    if (key === last_key && canvas.firstChild) {
      return; // nothing changed; avoid re-layout flicker
    }
    const seq = ++render_seq;
    try {
      const mermaid = await loadMermaid();
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: {
          darkMode: theme === 'dark',
          background: p.bg,
          primaryColor: p.open.fill,
          primaryTextColor: p.open.text,
          primaryBorderColor: p.border,
          lineColor: p.fg_muted,
          textColor: p.fg,
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif'
        },
        flowchart: { htmlLabels: true, useMaxWidth: false, wrappingWidth: 280 }
      });
      const { svg } = await mermaid.render(`graph-svg-${seq}`, text);
      if (seq !== render_seq) {
        return; // a newer render started
      }
      canvas.innerHTML = svg;
      last_key = key;
      node_to_issue = new Map(
        Array.from(node_ids.entries()).map(([issue, node]) => [node, issue])
      );
    } catch (err) {
      log('mermaid render failed: %o', err);
      canvas.textContent = `Could not render graph: ${String(
        /** @type {any} */ (err)?.message || err
      )}`;
      last_key = '';
    }
  }

  // Redraw with the matching palette when the Dark switch flips.
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(() => doRender()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  if (issue_stores.subscribe) {
    issue_stores.subscribe((client_id) => {
      if (
        !client_id ||
        client_id === EPICS_CLIENT ||
        client_id === childrenClient(epic_id)
      ) {
        const before = epic_id;
        doRender();
        if (epic_id !== before) {
          void ensureChildrenSub();
        }
      }
    });
  }

  return {
    /**
     * Start or stop the view's subscriptions as the tab is shown or hidden.
     *
     * @param {boolean} is_active
     */
    setActive(is_active) {
      if (is_active === active) {
        return;
      }
      active = is_active;
      if (active) {
        last_key = '';
        void sub(EPICS_CLIENT, { type: 'epics' }).then(() => {
          resolveEpic();
          return ensureChildrenSub();
        });
        doRender();
      } else {
        void unsubAll();
      }
    },
    /** Drop subscriptions and selection after a workspace switch. */
    async reset() {
      await unsubAll();
      epic_id = '';
      last_key = '';
      if (active) {
        await sub(EPICS_CLIENT, { type: 'epics' });
        resolveEpic();
        await ensureChildrenSub();
        doRender();
      }
    }
  };
}
