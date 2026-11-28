import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingGates, whatProModel, whatProUrl } from '../src/license/github-obsidian';
import { PRO_FEATURES } from '../src/pro-features';
import { PRO_UI, SPONSORS, proUpgradeUrl } from '../src/pro';
import { SAMPLE_GRAPH, whatProFeatures } from '../src/what-pro';
import manifest from '../manifest.json';

const ROOT = join(import.meta.dirname, '..');
const read = (file: string): string | null => {
	try {
		return readFileSync(join(ROOT, file), 'utf8');
	} catch {
		return null;
	}
};
const demo = (id: string): HTMLElement => {
	const el = document.createElement('div');
	const f = whatProFeatures().find((x) => x.id === id);
	if (!f) throw new Error(`no feature ${id}`);
	f.demo(el);
	return el;
};

describe('What Pro adds: feature list', () => {
	it('lists the 4 Pro features of the plugin, one line each', () => {
		expect(PRO_FEATURES.map((f) => f.id)).toEqual([
			'subgraph-packer',
			'cluster-bridge',
			'missing-links',
			'canvas-export',
		]);
		for (const f of PRO_FEATURES) expect(f.line).toMatch(/^[A-Z].{20,160}\.$/);
		expect(whatProFeatures().map((f) => f.line)).toEqual(PRO_FEATURES.map((f) => f.line));
	});

	it('each listed feature has its Pro gate in src', () => {
		expect(missingGates(PRO_FEATURES, read)).toEqual([]);
	});

	it('negative control: a listed feature without a gate in src fails the gate check', () => {
		const ghost = {
			id: 'ghost',
			line: 'Upload the entire vault graph to an external cloud database.',
			gate: { file: 'src/main.ts', text: "proNotice('Cloud graph sync')" },
		};
		expect(missingGates([...PRO_FEATURES, ghost], read)).toEqual(['ghost']);
	});

	it('the README Pro section has the same lines and the same price text', () => {
		const readme = read('README.md') ?? '';
		const section = readme.slice(readme.indexOf('\n## Pro\n'));
		expect(section.startsWith('\n## Pro\n')).toBe(true);
		for (const f of PRO_FEATURES) expect(section).toContain(`\n- ${f.line}\n`);
		expect(section).toContain(PRO_UI.priceText);
	});
});

describe('What Pro adds: price, upgrade URL and button', () => {
	it('the Sponsor $15 once button opens the one-time tab with metadata_source=<plugin id>-whatpro', () => {
		const m = whatProModel(null, { pluginId: manifest.id, features: PRO_FEATURES, priceText: PRO_UI.priceText }, SPONSORS);
		expect(m.sponsorText).toBe('Sponsor $15 once');
		expect(m.sponsorUrl).toBe(whatProUrl(SPONSORS, manifest.id));
		expect(m.priceText).toBe(PRO_UI.priceText);
	});

	it('builds contextual upgrade URLs routed via /pro/go', () => {
		expect(proUpgradeUrl('side-panel')).toBe('https://notemods.com/pro/go?p=agent-memory-graph&s=side-panel');
		expect(proUpgradeUrl('settings')).toBe('https://notemods.com/pro/go?p=agent-memory-graph&s=settings');
	});
});

describe('What Pro adds: demos on sample graph', () => {
	const codes = (el: HTMLElement): string[] => [...el.querySelectorAll('code')].map((c) => c.textContent ?? '');

	it('subgraph-packer: packs sample graph as JSON', () => {
		const out = codes(demo('subgraph-packer'));
		expect(out[0]).toContain('agent-memory-graph/v1');
		expect(out[0]).toContain('Agent Architecture');
	});

	it('cluster-bridge: reports connected cluster and bridge notes', () => {
		const out = codes(demo('cluster-bridge'));
		expect(out[0]).toContain('Cluster #1');
		expect(out[0]).toContain('Bridge:');
	});

	it('missing-links: reports missing-link suggestions', () => {
		const out = codes(demo('missing-links'));
		expect(out[0]).toContain('score');
	});

	it('canvas-export: builds JSON Canvas 1.0 preview', () => {
		const out = codes(demo('canvas-export'));
		expect(out[0]).toContain('nodeCount');
		expect(out[0]).toContain('Memory/Agent Architecture.md');
	});

	it('the demos do not mutate sample graph', () => {
		const before = JSON.stringify(SAMPLE_GRAPH);
		for (const f of PRO_FEATURES) demo(f.id);
		expect(JSON.stringify(SAMPLE_GRAPH)).toBe(before);
	});
});
