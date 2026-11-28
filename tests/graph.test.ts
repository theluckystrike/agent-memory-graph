import { describe, expect, it } from 'vitest';
import {
	analyzeClustersAndBridges,
	buildCanvasSubgraph,
	buildMemoryGraph,
	computePageRank,
	estimateTokens,
	evaluateMemoryGraphCase,
	extractNeighborhood,
	extractWikilinks,
	findHubs,
	findOrphans,
	formatOneHopContext,
	formatSubgraphJson,
	formatSubgraphMarkdown,
	packSubgraph,
	parseMemoryNote,
	suggestMissingLinks,
	type RawNoteInput,
} from '../src/graph';
import { DEFAULT_SETTINGS, normalizeSettings, parseExcludedFolders } from '../src/settings';
import { resolveUniqueCanvasPath } from '../src/vault-scanner';

const NOW = Date.parse('2026-11-26T12:00:00Z');

const RICH_NOTES: RawNoteInput[] = [
	{
		path: 'Memory/Agent Architecture.md',
		mtime: NOW - 1 * 86_400_000,
		content: [
			'---',
			'memory_type: decision',
			'entity: [Agent Runtime, Memory Graph]',
			'tags: [architecture, memory]',
			'confidence: 0.95',
			'---',
			'Use [[Auth Policy|Auth]] and [[Deploy Procedure#Checklist]] for safe local execution.',
			'```md',
			'[[Ignored In Code Fence]]',
			'```',
			'Inline `[[Ignored Inline]]` should not link.',
		].join('\n'),
	},
	{
		path: 'Memory/Auth Policy.md',
		mtime: NOW - 2 * 86_400_000,
		content: [
			'---',
			'memory_type: fact',
			'entity:',
			'  - Auth Service',
			'  - Agent Runtime',
			'tags: [security]',
			'confidence: 90%',
			'---',
			'Zero-network by default. Linked to [[Incident 2026-11]] and back to [[Agent Architecture]].',
		].join('\n'),
	},
	{
		path: 'Memory/Deploy Procedure.md',
		mtime: NOW - 3 * 86_400_000,
		content: [
			'---',
			'memory_type: procedure',
			'entity: Release Pipeline',
			'tags: [ops]',
			'confidence: 0.88',
			'---',
			'Check ![[Style Preference]] before shipping.',
		].join('\n'),
	},
	{
		path: 'Memory/Style Preference.md',
		mtime: NOW - 10 * 86_400_000,
		content: [
			'---',
			'memory_type: preference',
			'entity: Editor UX',
			'tags: [ux]',
			'confidence: 0.85',
			'---',
			'Keep labels concise and sentence case.',
		].join('\n'),
	},
	{
		path: 'Memory/Incident 2026-11.md',
		mtime: NOW - 4 * 86_400_000,
		content: [
			'---',
			'memory_type: episodic',
			'entity: [Auth Service]',
			'tags: [security, incident]',
			'confidence: 0.8',
			'---',
			'Resolved token overflow during stress test.',
		].join('\n'),
	},
	{
		path: 'Memory/Cache Fact.md',
		mtime: NOW - 5 * 86_400_000,
		content: [
			'---',
			'memory_type: fact',
			'entity: [Agent Runtime]',
			'tags: [architecture]',
			'confidence: 0.82',
			'---',
			'Agent Architecture caches parsed metadata in memory.',
		].join('\n'),
	},
	{
		path: 'Memory/Orphan Note.md',
		mtime: NOW - 20 * 86_400_000,
		content: [
			'---',
			'memory_type: episodic',
			'tags: [misc]',
			'---',
			'Isolated note with zero incoming or outgoing links.',
		].join('\n'),
	},
];

describe('parseMemoryNote and wikilink extraction', () => {
	it('parses YAML frontmatter, confidence percentages, block lists, and ignores code-block wikilinks', () => {
		const arch = parseMemoryNote(RICH_NOTES[0]!);
		expect(arch.memoryType).toBe('decision');
		expect(arch.entities).toEqual(['Agent Runtime', 'Memory Graph']);
		expect(arch.tags).toEqual(['architecture', 'memory']);
		expect(arch.confidence).toBe(0.95);
		expect(arch.rawLinks).toEqual(['Auth Policy', 'Deploy Procedure']);

		const auth = parseMemoryNote(RICH_NOTES[1]!);
		expect(auth.memoryType).toBe('fact');
		expect(auth.entities).toEqual(['Auth Service', 'Agent Runtime']);
		expect(auth.confidence).toBe(0.9);
	});

	it('extracts aliases, headings, and embeds cleanly while ignoring code spans', () => {
		const links = extractWikilinks('See [[Alpha|A]], [[Beta#Sec]], ![[Gamma]], and `[[Delta]]`.');
		expect(links).toEqual(['Alpha', 'Beta', 'Gamma']);
	});
});

describe('buildMemoryGraph, PageRank, hubs, and orphans', () => {
	it('builds graph metrics, identifies hubs, and detects orphans', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		expect(graph.stats.nodeCount).toBe(7);
		expect(graph.stats.edgeCount).toBe(5);
		expect(graph.stats.orphanCount).toBe(2);

		const hubs = findHubs(graph, { limit: 3 });
		expect(hubs.length).toBeGreaterThanOrEqual(2);
		expect(hubs[0]!.node.degree).toBeGreaterThanOrEqual(2);

		const orphans = findOrphans(graph);
		expect(orphans.map((o) => o.id)).toContain('Memory/Orphan Note.md');
		expect(orphans.map((o) => o.id)).toContain('Memory/Cache Fact.md');

		const episodicOrphans = findOrphans(graph, { memoryTypeFilter: 'episodic' });
		expect(episodicOrphans.map((o) => o.id)).toEqual(['Memory/Orphan Note.md']);
	});

	it('computes deterministic PageRank summing close to 1.0', () => {
		const ranks = computePageRank(['a', 'b', 'c'], { a: ['b'], b: ['c'], c: ['a'] });
		const sum = (ranks['a'] ?? 0) + (ranks['b'] ?? 0) + (ranks['c'] ?? 0);
		expect(sum).toBeGreaterThan(0.99);
		expect(sum).toBeLessThan(1.01);
	});
});

describe('cycle-safe N-hop BFS and 1-hop context formatting', () => {
	it('terminates safely on self-loops and cycles and computes exact hop distances', () => {
		const cyclic = buildMemoryGraph([
			{ path: 'A.md', content: '---\nmemory_type: fact\n---\n[[A]] [[B]]' },
			{ path: 'B.md', content: '---\nmemory_type: decision\n---\n[[C]] [[A]]' },
			{ path: 'C.md', content: '---\nmemory_type: procedure\n---\n[[A]] [[D]]' },
			{ path: 'D.md', content: '---\nmemory_type: episodic\n---\n[[C]]' },
		]);

		const hop1 = extractNeighborhood(cyclic, 'A.md', 1);
		expect(hop1.hops).toEqual({ 'A.md': 0, 'B.md': 1, 'C.md': 1 });

		const hop2 = extractNeighborhood(cyclic, 'A.md', 2);
		expect(hop2.hops).toEqual({ 'A.md': 0, 'B.md': 1, 'C.md': 1, 'D.md': 2 });

		const filtered = extractNeighborhood(cyclic, 'A.md', 2, 'decision');
		expect(filtered.nodeIds).toEqual(['A.md', 'B.md']);
	});

	it('formats clean 1-hop entity context Markdown for AI agents', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		const md = formatOneHopContext(graph, 'Memory/Agent Architecture.md');
		expect(md).toContain('# Entity Memory Context: Agent Architecture');
		expect(md).toContain('Memory type: `decision`');
		expect(md).toContain('Auth Policy');
		expect(md).toContain('Deploy Procedure');
	});
});

describe('Pro features: subgraph packer, clusters/bridges, missing links, and .canvas export', () => {
	it('packs 2-to-3-hop subgraph within token budget and exports Markdown and valid JSON', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		const pack = packSubgraph(graph, 'Memory/Agent Architecture.md', {
			maxHops: 2,
			tokenBudget: 450,
			nowMs: NOW,
			format: 'markdown',
		});
		const md = formatSubgraphMarkdown(pack);
		expect(estimateTokens(md)).toBeLessThanOrEqual(450);
		expect(pack.tokensUsed).toBeLessThanOrEqual(450);
		expect(pack.nodes[0]?.node.id).toBe('Memory/Agent Architecture.md');
		expect(pack.nodes.length).toBeGreaterThanOrEqual(2);
		expect(md).toContain('# Agent Memory Subgraph Pack: Agent Architecture');
		expect(md).toContain('## Relationships');

		const jsonPack = packSubgraph(graph, 'Memory/Agent Architecture.md', {
			maxHops: 2,
			tokenBudget: 500,
			nowMs: NOW,
			format: 'json',
		});
		const jsonStr = formatSubgraphJson(jsonPack);
		expect(estimateTokens(jsonStr)).toBeLessThanOrEqual(500);
		const parsed = JSON.parse(jsonStr) as { schema: string; nodes: unknown[]; edges: unknown[] };
		expect(parsed.schema).toBe('agent-memory-graph/v1');
		expect(parsed.nodes.length).toBe(jsonPack.nodes.length);
	});

	it('generates non-colliding canvas paths and handles folder-qualified links and frontmatter trailing spaces', () => {
		const existing = new Set(['Memory Canvases/Agent Architecture (2-hop).canvas']);
		const nextPath = resolveUniqueCanvasPath('Memory Canvases', 'Agent Architecture', 2, (p) => existing.has(p));
		expect(nextPath).toBe('Memory Canvases/Agent Architecture (2-hop) 2.canvas');

		const parsed = parseMemoryNote({
			path: 'Memory/Trailing.md',
			content: '---\nmemory_type: fact\n---   \nLinks to [[Archive/Other]] and [[Keep]].',
		});
		expect(parsed.memoryType).toBe('fact');

		const g = buildMemoryGraph([
			{ path: 'Memory/Trailing.md', content: '---\nmemory_type: fact\n---\n[[Archive/Other]]' },
			{ path: 'Memory/Other.md', content: '---\nmemory_type: fact\n---\nDifferent folder.' },
		]);
		expect(g.stats.edgeCount).toBe(0);
	});

	it('identifies connected clusters and Tarjan articulation bridge notes', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		const report = analyzeClustersAndBridges(graph);
		expect(report.clusters.length).toBe(1);
		expect(report.clusters[0]?.size).toBe(5);
		expect(report.isolatedCount).toBe(2);

		const artIds = report.bridges.filter((b) => b.isArticulationPoint).map((b) => b.node.id);
		expect(artIds).toContain('Memory/Agent Architecture.md');
		expect(artIds).toContain('Memory/Auth Policy.md');
		expect(artIds).toContain('Memory/Deploy Procedure.md');
	});

	it('suggests missing links from shared entities and unlinked note mentions', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		const suggestions = suggestMissingLinks(graph, { limit: 10 });
		expect(suggestions.length).toBeGreaterThan(0);
		const archCache = suggestions.find(
			(s) =>
				(s.sourceId === 'Memory/Agent Architecture.md' && s.targetId === 'Memory/Cache Fact.md') ||
				(s.sourceId === 'Memory/Cache Fact.md' && s.targetId === 'Memory/Agent Architecture.md'),
		);
		expect(archCache).toBeDefined();
		expect(archCache!.reasons.some((r) => r.includes('shared entity'))).toBe(true);
	});

	it('exports valid JSON Canvas 1.0 subgraph with memory_type color coding', () => {
		const graph = buildMemoryGraph(RICH_NOTES);
		const canvas = buildCanvasSubgraph(graph, 'Memory/Agent Architecture.md', 2);
		expect(canvas.nodes.length).toBe(5);
		expect(canvas.edges.length).toBe(5);
		const seedNode = canvas.nodes.find((n) => n.file === 'Memory/Agent Architecture.md');
		expect(seedNode?.color).toBe('2');
		expect(seedNode?.type).toBe('file');
	});

	it('evaluates golden vector cases deterministically', () => {
		const res = evaluateMemoryGraphCase({
			op: 'build',
			notes: RICH_NOTES,
		}) as { nodeCount: number; orphanCount: number };
		expect(res.nodeCount).toBe(7);
		expect(res.orphanCount).toBe(2);
	});
});

describe('settings normalization', () => {
	it('clamps out-of-range values and parses excluded folders cleanly', () => {
		const s = normalizeSettings({
			hubLimit: 999,
			defaultPackHops: 9,
			defaultTokenBudget: 50,
			defaultPackFormat: 'json',
		});
		expect(s.hubLimit).toBe(50);
		expect(s.defaultPackHops).toBe(3);
		expect(s.defaultTokenBudget).toBe(200);
		expect(s.defaultPackFormat).toBe('json');
		expect(parseExcludedFolders(' Templates , Archive , ')).toEqual(['Templates', 'Archive']);
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
	});
});
