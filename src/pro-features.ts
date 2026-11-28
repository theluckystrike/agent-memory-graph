// The Pro features of this plugin, one line each. The "What Pro adds" window, the README Pro section and notemods.com
// use these lines word for word. Each gate is a text of the Pro check in src; tests/what-pro.test.ts checks it.
// No imports with code: tools and tests read this file as plain data.
import type { WhatProFeature } from './license/github-obsidian';

export const PRO_FEATURES: WhatProFeature[] = [
	{
		id: 'subgraph-packer',
		line: 'Pack 2-to-3-hop subgraphs within a token budget ranked by PageRank, degree, recency, and confidence as Markdown or JSON.',
		gate: { file: 'src/main.ts', text: "proNotice('Token-budgeted 2-to-3-hop subgraph packer')" },
	},
	{
		id: 'cluster-bridge',
		line: 'Analyze connected-component memory clusters and bridge notes that link separate knowledge areas.',
		gate: { file: 'src/main.ts', text: "proNotice('Cluster and bridge-note analyzer')" },
	},
	{
		id: 'missing-links',
		line: 'Generate a missing-link suggestion report from shared entities, unlinked note mentions, and common neighbors.',
		gate: { file: 'src/main.ts', text: "proNotice('Missing-link suggestion report')" },
	},
	{
		id: 'canvas-export',
		line: 'Export the active note subgraph to an Obsidian Canvas file laid out by hop distance and colored by memory type.',
		gate: { file: 'src/main.ts', text: "proNotice('Obsidian Canvas subgraph export')" },
	},
];
