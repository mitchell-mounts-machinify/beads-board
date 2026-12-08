import { describe, expect, test } from 'vitest';
import { GRAPH_PALETTES, buildEpicMermaid } from './graph.js';

const children = [
  {
    id: 'e.1',
    title: 'First "quoted" <b>',
    status: 'closed',
    dependencies: [{ depends_on_id: 'e', type: 'parent-child' }]
  },
  {
    id: 'e.2',
    title: 'Second',
    status: 'in_progress',
    dependencies: [{ depends_on_id: 'e.1', type: 'blocks' }]
  },
  {
    id: 'e.3',
    title: 'Third',
    status: 'blocked',
    dependencies: [
      { depends_on_id: 'e.2', type: 'blocks' },
      { depends_on_id: 'other-9', type: 'blocks' }
    ]
  }
];

describe('buildEpicMermaid', () => {
  test('draws blocker -> blocked edges and escapes labels', () => {
    const { text, node_ids } = buildEpicMermaid(children, {
      hide_closed: false,
      epic_id: 'e'
    });
    /** @param {string} id */
    const n = (id) => node_ids.get(id);
    expect(text).toContain(`${n('e.1')} --> ${n('e.2')}`);
    expect(text).toContain(`${n('e.2')} --> ${n('e.3')}`);
    expect(text).toContain('#quot;quoted#quot; #lt;b#gt;');
    expect(text).toContain(':::in_progress');
    expect(text).not.toMatch(/--> .*\be\b"/); // epic itself is never a node
  });

  test('shows blockers outside the epic as external nodes', () => {
    const { text, node_ids } = buildEpicMermaid(children, {
      hide_closed: false,
      epic_id: 'e'
    });
    expect(text).toContain(`${node_ids.get('other-9')}["other-9"]:::external`);
  });

  test('hide_closed drops closed children and their edges', () => {
    const { text, node_ids } = buildEpicMermaid(children, {
      hide_closed: true,
      epic_id: 'e'
    });
    expect(node_ids.has('e.1')).toBe(false);
    expect(text).not.toContain('First');
    expect(text).toContain(`${node_ids.get('e.2')} --> ${node_ids.get('e.3')}`);
  });

  test('labels carry a status icon so status never relies on color', () => {
    const { text } = buildEpicMermaid(children, {
      hide_closed: false,
      epic_id: 'e'
    });
    expect(text).toContain('✓ e.1');
    expect(text).toContain('◐ e.2');
    expect(text).toContain('● e.3');
  });

  test('uses the Primer colorblind palette for the requested theme', () => {
    const dark = buildEpicMermaid(children, {
      hide_closed: false,
      epic_id: 'e',
      theme: 'dark'
    }).text;
    expect(dark).toContain(
      `classDef blocked fill:${GRAPH_PALETTES.dark.blocked.fill},stroke:${GRAPH_PALETTES.dark.blocked.stroke}`
    );
    expect(dark).toContain(
      `classDef in_progress fill:${GRAPH_PALETTES.dark.in_progress.fill}`
    );
    const light = buildEpicMermaid(children, {
      hide_closed: false,
      epic_id: 'e',
      theme: 'light'
    }).text;
    expect(light).toContain(`stroke:${GRAPH_PALETTES.light.blocked.stroke}`);
  });

  test('open is light and closed is dark in both themes', () => {
    /** @param {string} hex */
    const lum = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const p of [GRAPH_PALETTES.dark, GRAPH_PALETTES.light]) {
      expect(lum(p.open.fill)).toBeGreaterThan(200);
      expect(lum(p.closed.fill)).toBeLessThan(60);
    }
  });
});
