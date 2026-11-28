// "What Pro adds" for Agent Memory Graph: each Pro feature from pro-features.ts paired with a live
// in-memory demo that runs the real graph engine on sample memory notes. Never reads or writes vault files.
import type { App } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { demoText, showWhatProAdds, type WhatProDemoFeature, type WhatProModal } from './license/github-obsidian';
import {
	analyzeClustersAndBridges,
	buildCanvasSubgraph,
	buildMemoryGraph,
	formatSubgraphJson,
	packSubgraph,
	suggestMissingLinks,
	type MemoryGraph,
	type RawNoteInput,
} from './graph';
import { PRO_FEATURES } from './pro-features';
import { PRO_UI, SPONSORS } from './pro';

const SAMPLE_NOW_MS = Date.parse('2026-11-26T12:00:00Z');

export const SAMPLE_NOTES: readonly RawNoteInput[] = [
	{
		path: 'Memory/Agent Architecture.md',
		mtime: SAMPLE_NOW_MS - 1 * 86_400_000,
		content: [
			'---',
			'memory_type: decision',
			'entity: [Agent Runtime, Memory Graph]',
			'tags: [architecture, memory]',
			'confidence: 0.95',
			'---',
			'Use a local graph index linked to [[Auth Policy]] and [[Deploy Procedure]] for deterministic context retrieval.',
		].join('\n'),
	},
	{
		path: 'Memory/Auth Policy.md',
		mtime: SAMPLE_NOW_MS - 3 * 86_400_000,
		content: [
			'---',
			'memory_type: fact',
			'entity: [Auth Service, Agent Runtime]',
			'tags: [security, auth]',
			'confidence: 0.9',
			'---',
			'All local agent tools run without external API keys. Verified during [[Incident 2026-11]].',
		].join('\n'),
	},
	{
		path: 'Memory/Deploy Procedure.md',
		mtime: SAMPLE_NOW_MS - 2 * 86_400_000,
		content: [
			'---',
			'memory_type: procedure',
			'entity: [Release Pipeline]',
			'tags: [release, ops]',
			'confidence: 0.88',
			'---',
			'Run unit tests, E2E checks, and [[Style Preference]] lint before tagging.',
		].join('\n'),
	},
	{
		path: 'Memory/Style Preference.md',
		mtime: SAMPLE_NOW_MS - 10 * 86_400_000,
		content: [
			'---',
			'memory_type: preference',
			'entity: [Editor UX]',
			'tags: [ux, style]',
			'confidence: 0.85',
			'---',
			'Prefer concise sentence-case labels and zero-network local previews.',
		].join('\n'),
	},
	{
		path: 'Memory/Incident 2026-11.md',
		mtime: SAMPLE_NOW_MS - 5 * 86_400_000,
		content: [
			'---',
			'memory_type: episodic',
			'entity: [Auth Service]',
			'tags: [security, incident]',
			'confidence: 0.8',
			'---',
			'Token budget overflow resolved after tightening Release Pipeline pack limits.',
		].join('\n'),
	},
	{
		path: 'Memory/Cache Fact.md',
		mtime: SAMPLE_NOW_MS - 4 * 86_400_000,
		content: [
			'---',
			'memory_type: fact',
			'entity: [Agent Runtime]',
			'tags: [architecture]',
			'confidence: 0.82',
			'---',
			'Agent Architecture caches parsed frontmatter in memory for fast side-panel updates.',
		].join('\n'),
	},
];

/** Sample graph built in memory for the Pro demos. */
export const SAMPLE_GRAPH: Readonly<MemoryGraph> = buildMemoryGraph(SAMPLE_NOTES);

const DEMOS: Record<string, (el: HTMLElement) => void> = {
	'subgraph-packer': (el) => {
		const pack = packSubgraph(SAMPLE_GRAPH, 'Memory/Agent Architecture.md', {
			maxHops: 2,
			tokenBudget: 480,
			nowMs: SAMPLE_NOW_MS,
			format: 'json',
		});
		const jsonPreview = formatSubgraphJson(pack);
		const summary = `Packed ${pack.nodes.length}/${pack.candidateCount} nodes (${pack.tokensUsed}/${pack.tokenBudget} tokens, ${pack.edges.length} edges)`;
		demoText(el, summary, jsonPreview.slice(0, 420));
	},
	'cluster-bridge': (el) => {
		const report = analyzeClustersAndBridges(SAMPLE_GRAPH);
		const clusterLine = report.clusters
			.map((c) => `Cluster #${c.id}: ${c.size} notes (dominant: ${c.dominantMemoryType})`)
			.join('\n');
		const bridgeLine = report.bridges
			.slice(0, 3)
			.map((b) => `Bridge: ${b.node.title} — ${b.reason}`)
			.join('\n');
		demoText(
			el,
			`${report.clusters.length} cluster(s), ${report.bridges.length} bridge note(s), ${report.isolatedCount} isolated:`,
			[clusterLine, bridgeLine].filter(Boolean).join('\n'),
		);
	},
	'missing-links': (el) => {
		const suggestions = suggestMissingLinks(SAMPLE_GRAPH, { limit: 3 });
		const lines = suggestions.map(
			(s) => `${s.sourceTitle} <-> ${s.targetTitle} (score ${s.score}): ${s.reasons.join(', ')}`,
		);
		demoText(el, `Top ${suggestions.length} missing-link suggestions:`, lines.join('\n'));
	},
	'canvas-export': (el) => {
		const canvas = buildCanvasSubgraph(SAMPLE_GRAPH, 'Memory/Agent Architecture.md', 2);
		const preview = JSON.stringify(
			{
				nodeCount: canvas.nodes.length,
				edgeCount: canvas.edges.length,
				sampleNode: canvas.nodes[0],
			},
			null,
			2,
		);
		demoText(el, `JSON Canvas 1.0 (${canvas.nodes.length} file nodes, ${canvas.edges.length} edges):`, preview);
	},
};

export function whatProFeatures(): WhatProDemoFeature[] {
	return PRO_FEATURES.map((f) => ({
		...f,
		demo: DEMOS[f.id] ?? ((el: HTMLElement) => void el.createEl('p', { text: f.line })),
	}));
}

export function openWhatPro(app: App, pro: SponsorsManager | null, pluginId: string, pluginName: string): WhatProModal {
	return showWhatProAdds(app, pro, { pluginId, pluginName, features: whatProFeatures(), priceText: PRO_UI.priceText }, SPONSORS);
}
