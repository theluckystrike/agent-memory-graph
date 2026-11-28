// Pure TypeScript zero-network graph engine for Agent Memory Graph.
// No Obsidian imports: runs identically in Obsidian, Vitest, and golden vector checks.

export const MEMORY_TYPES = ['fact', 'decision', 'preference', 'procedure', 'episodic'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];
export type MemoryTypeOrUntyped = MemoryType | 'untyped';
export type MemoryTypeFilter = MemoryType | 'all';

export interface RawNoteInput {
	/** Vault-relative path, e.g. "Memory/Auth Decision.md". */
	path: string;
	/** Raw Markdown content including optional YAML frontmatter. */
	content: string;
	/** Last modified timestamp in epoch milliseconds (0 if unknown). */
	mtime?: number;
}

export interface MemoryNode {
	/** Canonical vault-relative path (unique node id). */
	id: string;
	path: string;
	title: string;
	memoryType: MemoryTypeOrUntyped;
	entities: string[];
	tags: string[];
	confidence: number;
	mtime: number;
	tokenEstimate: number;
	excerpt: string;
	rawLinks: string[];
	outgoing: string[];
	incoming: string[];
	outDegree: number;
	inDegree: number;
	/** Unique undirected neighbor count. */
	degree: number;
	pageRank: number;
}

export interface MemoryEdge {
	from: string;
	to: string;
	kind: 'wikilink' | 'entity';
}

export interface MemoryGraph {
	nodes: Record<string, MemoryNode>;
	nodeIds: string[];
	edges: MemoryEdge[];
	entityIndex: Record<string, string[]>;
	stats: {
		nodeCount: number;
		edgeCount: number;
		orphanCount: number;
		memoryTypeCounts: Record<MemoryTypeOrUntyped, number>;
	};
}

export interface NeighborhoodResult {
	seedId: string;
	maxHops: number;
	hops: Record<string, number>;
	nodeIds: string[];
	outgoingOneHop: MemoryNode[];
	incomingOneHop: MemoryNode[];
	edges: MemoryEdge[];
}

export interface HubEntry {
	node: MemoryNode;
	score: number;
}

export interface SubgraphPackOptions {
	maxHops: number;
	tokenBudget: number;
	nowMs?: number;
	memoryTypeFilter?: MemoryTypeFilter;
	includeExcerptChars?: number;
	format?: 'markdown' | 'json';
}

export interface PackedNode {
	node: MemoryNode;
	hop: number;
	score: number;
	tokensUsed: number;
	includedExcerpt: string;
	truncated: boolean;
}

export interface SubgraphPackResult {
	seedId: string;
	maxHops: number;
	tokenBudget: number;
	tokensUsed: number;
	candidateCount: number;
	omittedCount: number;
	nodes: PackedNode[];
	edges: MemoryEdge[];
}

export interface MemoryCluster {
	id: number;
	nodeIds: string[];
	size: number;
	hubId: string;
	dominantMemoryType: MemoryTypeOrUntyped;
	memoryTypeCounts: Record<MemoryTypeOrUntyped, number>;
}

export interface BridgeNote {
	node: MemoryNode;
	isArticulationPoint: boolean;
	connectedMemoryTypes: MemoryTypeOrUntyped[];
	componentSize: number;
	reason: string;
}

export interface ClusterBridgeReport {
	clusters: MemoryCluster[];
	bridges: BridgeNote[];
	isolatedCount: number;
}

export interface MissingLinkSuggestion {
	sourceId: string;
	targetId: string;
	sourceTitle: string;
	targetTitle: string;
	score: number;
	reasons: string[];
}

export interface CanvasFileNode {
	id: string;
	type: 'file';
	file: string;
	x: number;
	y: number;
	width: number;
	height: number;
	color?: string;
}

export interface CanvasEdge {
	id: string;
	fromNode: string;
	toNode: string;
	fromSide?: 'top' | 'right' | 'bottom' | 'left';
	toSide?: 'top' | 'right' | 'bottom' | 'left';
}

export interface CanvasDocument {
	nodes: CanvasFileNode[];
	edges: CanvasEdge[];
}

const MEMORY_TYPE_SET = new Set<string>(MEMORY_TYPES);

export const MEMORY_TYPE_CANVAS_COLOR: Record<MemoryTypeOrUntyped, string | undefined> = {
	fact: '5',
	decision: '2',
	preference: '6',
	procedure: '4',
	episodic: '3',
	untyped: undefined,
};

export function normalizeMemoryType(raw: unknown): MemoryTypeOrUntyped {
	if (typeof raw !== 'string') return 'untyped';
	const clean = raw.trim().toLowerCase();
	if (MEMORY_TYPE_SET.has(clean)) return clean as MemoryType;
	return 'untyped';
}

export function normalizeConfidence(raw: unknown, isTypedMemory: boolean): number {
	const fallback = isTypedMemory ? 0.7 : 0.5;
	if (typeof raw === 'number' && Number.isFinite(raw)) {
		const val = raw > 1 && raw <= 100 ? raw / 100 : raw;
		return Math.max(0, Math.min(1, Number(val.toFixed(3))));
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) return fallback;
		if (trimmed.endsWith('%')) {
			const num = Number.parseFloat(trimmed.slice(0, -1));
			if (Number.isFinite(num)) return Math.max(0, Math.min(1, Number((num / 100).toFixed(3))));
		}
		const num = Number.parseFloat(trimmed);
		if (Number.isFinite(num)) {
			const val = num > 1 && num <= 100 ? num / 100 : num;
			return Math.max(0, Math.min(1, Number(val.toFixed(3))));
		}
	}
	return fallback;
}

export function estimateTokens(text: string): number {
	const clean = text.trim();
	if (!clean) return 0;
	return Math.max(1, Math.ceil(clean.length / 4));
}

export function titleFromPath(path: string): string {
	const normalized = path.replace(/\\/g, '/');
	const slash = normalized.lastIndexOf('/');
	const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
	return base.replace(/\.md$/i, '');
}

function unquoteYamlScalar(raw: string): string {
	const s = raw.trim();
	if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
		return s.slice(1, -1).trim();
	}
	return s;
}

function parseYamlListValue(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
		const inner = trimmed.slice(1, -1).trim();
		if (!inner) return [];
		return inner
			.split(',')
			.map((item) => unquoteYamlScalar(item))
			.filter((item) => item.length > 0);
	}
	const single = unquoteYamlScalar(trimmed);
	return single ? [single] : [];
}

/** Lightweight zero-dependency YAML frontmatter parser for memory graph fields. */
export function parseFrontmatterAndBody(content: string): {
	frontmatter: Record<string, string | string[]>;
	body: string;
} {
	const normalized = content.replace(/\r\n/g, '\n');
	if (!/^---[ \t]*(?:\n|$)/.test(normalized)) {
		return { frontmatter: {}, body: normalized };
	}
	const firstNl = normalized.indexOf('\n');
	if (firstNl < 0) {
		return { frontmatter: {}, body: normalized };
	}
	const rest = normalized.slice(firstNl + 1);
	const closeMatch = /^---[ \t]*(?:\n|$)/m.exec(rest);
	if (!closeMatch) {
		return { frontmatter: {}, body: normalized };
	}
	const yamlBlock = rest.slice(0, closeMatch.index);
	const body = rest.slice(closeMatch.index + closeMatch[0].length);
	const fm: Record<string, string | string[]> = {};
	const lines = yamlBlock.split('\n');
	let currentListKey: string | null = null;

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;

		if (currentListKey && /^\s*-\s+/.test(line)) {
			const val = unquoteYamlScalar(line.replace(/^\s*-\s+/, ''));
			if (val) {
				const prev = fm[currentListKey];
				if (Array.isArray(prev)) prev.push(val);
				else fm[currentListKey] = [val];
			}
			continue;
		}

		currentListKey = null;
		const colonIdx = line.indexOf(':');
		if (colonIdx <= 0) continue;
		const key = line.slice(0, colonIdx).trim().toLowerCase();
		const rest = line.slice(colonIdx + 1).trim();
		if (!key) continue;

		if (!rest) {
			fm[key] = [];
			currentListKey = key;
		} else if (rest.startsWith('[') && rest.endsWith(']')) {
			fm[key] = parseYamlListValue(rest);
		} else {
			fm[key] = unquoteYamlScalar(rest);
		}
	}

	return { frontmatter: fm, body };
}

/** Strips fenced code blocks and inline code spans before scanning for wikilinks or tags. */
function stripCodeRegions(body: string): string {
	// Remove fenced code blocks (``` or ~~~)
	const withoutFences = body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, ' ');
	// Remove inline code spans
	return withoutFences.replace(/`[^`\n]+`/g, ' ');
}

/** Extracts raw wikilink targets from Markdown body (ignoring code blocks and inline code). */
export function extractWikilinks(body: string): string[] {
	const cleaned = stripCodeRegions(body);
	const links: string[] = [];
	const seen = new Set<string>();
	const regex = /!?\[\[([^\]\n]+)\]\]/g;
	let match: RegExpExecArray | null = regex.exec(cleaned);
	while (match !== null) {
		const raw = match[1]?.trim() ?? '';
		if (raw) {
			// Strip alias "|..." then heading/block "#..."
			const beforeAlias = raw.split('|')[0]?.trim() ?? '';
			const target = beforeAlias.split('#')[0]?.trim() ?? '';
			if (target && !seen.has(target)) {
				seen.add(target);
				links.push(target);
			}
		}
		match = regex.exec(cleaned);
	}
	return links;
}

function extractInlineTags(body: string): string[] {
	const cleaned = stripCodeRegions(body);
	const tags: string[] = [];
	const seen = new Set<string>();
	const regex = /(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9/_-]*)/g;
	let match: RegExpExecArray | null = regex.exec(cleaned);
	while (match !== null) {
		const tag = (match[1] ?? '').trim().toLowerCase();
		if (tag && !seen.has(tag)) {
			seen.add(tag);
			tags.push(tag);
		}
		match = regex.exec(cleaned);
	}
	return tags;
}

function buildExcerpt(body: string, maxChars = 280): string {
	const compact = body
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (compact.length <= maxChars) return compact;
	return `${compact.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function parseDateMs(raw: unknown): number {
	if (typeof raw !== 'string' || !raw.trim()) return 0;
	const ms = Date.parse(raw.trim());
	return Number.isFinite(ms) ? ms : 0;
}

function toStringList(raw: string | string[] | undefined): string[] {
	if (!raw) return [];
	if (Array.isArray(raw)) return raw.map((s) => s.trim()).filter((s) => s.length > 0);
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

/** Parses one Markdown note into a MemoryNode (links resolved during buildMemoryGraph). */
export function parseMemoryNote(input: RawNoteInput): MemoryNode {
	const path = input.path.replace(/\\/g, '/').replace(/^\/+/, '');
	const title = titleFromPath(path);
	const { frontmatter, body } = parseFrontmatterAndBody(input.content);

	const rawType = frontmatter['memory_type'] ?? frontmatter['memorytype'] ?? frontmatter['type'];
	const memoryType = normalizeMemoryType(Array.isArray(rawType) ? rawType[0] : rawType);
	const isTyped = memoryType !== 'untyped';

	const entitySet = new Set<string>();
	for (const e of [...toStringList(frontmatter['entity']), ...toStringList(frontmatter['entities'])]) {
		const clean = e.replace(/^\[\[|\]\]$/g, '').split('|')[0]?.trim() ?? '';
		if (clean) entitySet.add(clean);
	}

	const tagSet = new Set<string>();
	for (const t of toStringList(frontmatter['tags'])) {
		const clean = t.replace(/^#/, '').trim().toLowerCase();
		if (clean) tagSet.add(clean);
	}
	for (const t of extractInlineTags(body)) {
		tagSet.add(t);
	}

	const rawConf = frontmatter['confidence'];
	const confidence = normalizeConfidence(Array.isArray(rawConf) ? rawConf[0] : rawConf, isTyped);

	const fmDate = parseDateMs(frontmatter['updated']) || parseDateMs(frontmatter['created']);
	const mtime = typeof input.mtime === 'number' && input.mtime > 0 ? input.mtime : fmDate;

	const rawLinks = extractWikilinks(body);
	const excerpt = buildExcerpt(body, 600);
	const tokenEstimate = estimateTokens(`${title}\n${body}`);

	return {
		id: path,
		path,
		title,
		memoryType,
		entities: [...entitySet],
		tags: [...tagSet],
		confidence,
		mtime,
		tokenEstimate,
		excerpt,
		rawLinks,
		outgoing: [],
		incoming: [],
		outDegree: 0,
		inDegree: 0,
		degree: 0,
		pageRank: 0,
	};
}

function buildTargetResolver(nodes: Record<string, MemoryNode>): (rawTarget: string) => string | null {
	const byExactLower = new Map<string, string>();
	const byNoExtLower = new Map<string, string>();
	const byBaseLower = new Map<string, string>();

	// Sort deterministically so shorter paths win on basename collision
	const sortedIds = Object.keys(nodes).sort((a, b) => a.length - b.length || a.localeCompare(b));
	for (const id of sortedIds) {
		const lower = id.toLowerCase();
		const noExt = lower.replace(/\.md$/, '');
		const base = titleFromPath(id).toLowerCase();
		if (!byExactLower.has(lower)) byExactLower.set(lower, id);
		if (!byNoExtLower.has(noExt)) byNoExtLower.set(noExt, id);
		if (!byBaseLower.has(base)) byBaseLower.set(base, id);
	}

	return (rawTarget: string): string | null => {
		const clean = rawTarget.replace(/\\/g, '/').replace(/^\/+/, '').trim().toLowerCase();
		if (!clean) return null;
		const exact = byExactLower.get(clean);
		if (exact) return exact;
		const noExt = clean.replace(/\.md$/, '');
		const pathMatch = byNoExtLower.get(noExt);
		if (pathMatch) return pathMatch;
		// When the wikilink specifies an explicit folder path, do not falsely resolve to another folder's basename.
		if (clean.includes('/')) return null;
		const base = titleFromPath(clean).toLowerCase();
		return byBaseLower.get(base) ?? null;
	};
}

/** Computes deterministic iterative PageRank over directed edges. */
export function computePageRank(
	nodeIds: readonly string[],
	outgoingMap: Readonly<Record<string, readonly string[]>>,
	iterations = 20,
	damping = 0.85,
): Record<string, number> {
	const n = nodeIds.length;
	const ranks: Record<string, number> = {};
	if (n === 0) return ranks;

	const init = 1 / n;
	for (const id of nodeIds) ranks[id] = init;

	const base = (1 - damping) / n;
	for (let iter = 0; iter < iterations; iter++) {
		const next: Record<string, number> = {};
		let danglingSum = 0;
		for (const id of nodeIds) {
			next[id] = base;
			const outs = outgoingMap[id] ?? [];
			if (outs.length === 0) danglingSum += ranks[id] ?? 0;
		}
		const danglingShare = (damping * danglingSum) / n;
		for (const id of nodeIds) {
			next[id] = (next[id] ?? base) + danglingShare;
		}
		for (const id of nodeIds) {
			const outs = outgoingMap[id] ?? [];
			if (outs.length === 0) continue;
			const share = (damping * (ranks[id] ?? 0)) / outs.length;
			for (const target of outs) {
				if (target in next) {
					next[target] = (next[target] ?? 0) + share;
				}
			}
		}
		for (const id of nodeIds) {
			ranks[id] = next[id] ?? base;
		}
	}

	for (const id of nodeIds) {
		ranks[id] = Number((ranks[id] ?? 0).toFixed(6));
	}
	return ranks;
}

/** Builds a complete MemoryGraph from raw vault notes. */
export function buildMemoryGraph(inputs: readonly RawNoteInput[]): MemoryGraph {
	const nodes: Record<string, MemoryNode> = {};
	for (const input of inputs) {
		const node = parseMemoryNote(input);
		nodes[node.id] = node;
	}

	const nodeIds = Object.keys(nodes).sort((a, b) => a.localeCompare(b));
	const resolveTarget = buildTargetResolver(nodes);

	const edgeKeys = new Set<string>();
	const edges: MemoryEdge[] = [];
	const outSets: Record<string, Set<string>> = {};
	const inSets: Record<string, Set<string>> = {};
	const entityIndex: Record<string, string[]> = {};

	for (const id of nodeIds) {
		outSets[id] = new Set<string>();
		inSets[id] = new Set<string>();
		const node = nodes[id]!;
		for (const entity of node.entities) {
			const key = entity.toLowerCase();
			const list = (entityIndex[key] ??= []);
			if (!list.includes(id)) list.push(id);
		}
	}

	for (const id of nodeIds) {
		const node = nodes[id]!;
		for (const rawLink of node.rawLinks) {
			const targetId = resolveTarget(rawLink);
			if (!targetId || targetId === id) continue;
			const edgeKey = `${id}=>${targetId}`;
			if (!edgeKeys.has(edgeKey)) {
				edgeKeys.add(edgeKey);
				edges.push({ from: id, to: targetId, kind: 'wikilink' });
				outSets[id]!.add(targetId);
				inSets[targetId]!.add(id);
			}
		}
	}

	const outgoingMap: Record<string, string[]> = {};
	for (const id of nodeIds) {
		const node = nodes[id]!;
		node.outgoing = [...outSets[id]!].sort((a, b) => a.localeCompare(b));
		node.incoming = [...inSets[id]!].sort((a, b) => a.localeCompare(b));
		node.outDegree = node.outgoing.length;
		node.inDegree = node.incoming.length;
		const undirected = new Set<string>([...node.outgoing, ...node.incoming]);
		node.degree = undirected.size;
		outgoingMap[id] = node.outgoing;
	}

	const ranks = computePageRank(nodeIds, outgoingMap);
	const memoryTypeCounts: Record<MemoryTypeOrUntyped, number> = {
		fact: 0,
		decision: 0,
		preference: 0,
		procedure: 0,
		episodic: 0,
		untyped: 0,
	};
	let orphanCount = 0;

	for (const id of nodeIds) {
		const node = nodes[id]!;
		node.pageRank = ranks[id] ?? 0;
		memoryTypeCounts[node.memoryType] += 1;
		if (node.degree === 0) orphanCount += 1;
	}

	return {
		nodes,
		nodeIds,
		edges,
		entityIndex,
		stats: {
			nodeCount: nodeIds.length,
			edgeCount: edges.length,
			orphanCount,
			memoryTypeCounts,
		},
	};
}

/** Cycle-safe N-hop undirected BFS from a seed note. */
export function extractNeighborhood(
	graph: MemoryGraph,
	seedId: string,
	maxHops = 1,
	memoryTypeFilter: MemoryTypeFilter = 'all',
): NeighborhoodResult {
	const clampedHops = Math.max(1, Math.min(3, Math.floor(maxHops)));
	const seed = graph.nodes[seedId];
	if (!seed) {
		return {
			seedId,
			maxHops: clampedHops,
			hops: {},
			nodeIds: [],
			outgoingOneHop: [],
			incomingOneHop: [],
			edges: [],
		};
	}

	const hops: Record<string, number> = { [seedId]: 0 };
	const queue: Array<{ id: string; hop: number }> = [{ id: seedId, hop: 0 }];
	let head = 0;

	while (head < queue.length) {
		const current = queue[head++]!;
		if (current.hop >= clampedHops) continue;
		const node = graph.nodes[current.id];
		if (!node) continue;
		const neighbors = new Set<string>([...node.outgoing, ...node.incoming]);
		const sortedNeighbors = [...neighbors].sort((a, b) => a.localeCompare(b));
		for (const nextId of sortedNeighbors) {
			if (nextId in hops) continue;
			hops[nextId] = current.hop + 1;
			queue.push({ id: nextId, hop: current.hop + 1 });
		}
	}

	const matchesFilter = (id: string): boolean => {
		if (id === seedId || memoryTypeFilter === 'all') return true;
		return graph.nodes[id]?.memoryType === memoryTypeFilter;
	};

	const includedSet = new Set<string>(Object.keys(hops).filter(matchesFilter));
	const filteredHops: Record<string, number> = {};
	for (const id of includedSet) {
		filteredHops[id] = hops[id]!;
	}

	const nodeIds = [...includedSet].sort(
		(a, b) => (filteredHops[a] ?? 99) - (filteredHops[b] ?? 99) || a.localeCompare(b),
	);

	const outgoingOneHop = seed.outgoing
		.filter((id) => includedSet.has(id))
		.map((id) => graph.nodes[id]!)
		.sort((a, b) => b.pageRank - a.pageRank || a.title.localeCompare(b.title));

	const incomingOneHop = seed.incoming
		.filter((id) => includedSet.has(id))
		.map((id) => graph.nodes[id]!)
		.sort((a, b) => b.pageRank - a.pageRank || a.title.localeCompare(b.title));

	const edges = graph.edges.filter((e) => includedSet.has(e.from) && includedSet.has(e.to));

	return {
		seedId,
		maxHops: clampedHops,
		hops: filteredHops,
		nodeIds,
		outgoingOneHop,
		incomingOneHop,
		edges,
	};
}

/** Finds dense hub entities/notes ranked by degree and PageRank. */
export function findHubs(
	graph: MemoryGraph,
	options: { limit?: number; minDegree?: number; memoryTypeFilter?: MemoryTypeFilter } = {},
): HubEntry[] {
	const limit = Math.max(1, options.limit ?? 15);
	const minDegree = Math.max(1, options.minDegree ?? 1);
	const filter = options.memoryTypeFilter ?? 'all';

	let maxPR = 0;
	for (const id of graph.nodeIds) {
		const pr = graph.nodes[id]!.pageRank;
		if (pr > maxPR) maxPR = pr;
	}

	const entries: HubEntry[] = [];
	for (const id of graph.nodeIds) {
		const node = graph.nodes[id]!;
		if (node.degree < minDegree) continue;
		if (filter !== 'all' && node.memoryType !== filter) continue;
		const prBonus = maxPR > 0 ? node.pageRank / maxPR : 0;
		const score = Number((node.degree + prBonus).toFixed(4));
		entries.push({ node, score });
	}

	entries.sort((a, b) => b.score - a.score || b.node.degree - a.node.degree || a.node.path.localeCompare(b.node.path));
	return entries.slice(0, limit);
}

/** Finds isolated orphan memories/notes with zero links. */
export function findOrphans(
	graph: MemoryGraph,
	options: { limit?: number; memoryTypeFilter?: MemoryTypeFilter } = {},
): MemoryNode[] {
	const limit = Math.max(1, options.limit ?? 50);
	const filter = options.memoryTypeFilter ?? 'all';

	const orphans: MemoryNode[] = [];
	for (const id of graph.nodeIds) {
		const node = graph.nodes[id]!;
		if (node.degree !== 0) continue;
		if (filter !== 'all' && node.memoryType !== filter) continue;
		orphans.push(node);
	}

	orphans.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
	return orphans.slice(0, limit);
}

/** Formats the active note and its 1-hop neighborhood as clean Markdown for AI agents (Free). */
export function formatOneHopContext(
	graph: MemoryGraph,
	seedId: string,
	memoryTypeFilter: MemoryTypeFilter = 'all',
): string {
	const seed = graph.nodes[seedId];
	if (!seed) return '';
	const hood = extractNeighborhood(graph, seedId, 1, memoryTypeFilter);
	const lines: string[] = [
		`# Entity Memory Context: ${seed.title}`,
		'',
		`- Path: \`${seed.path}\``,
		`- Memory type: \`${seed.memoryType}\``,
		`- Confidence: ${Math.round(seed.confidence * 100)}%`,
		`- Entities: ${seed.entities.length > 0 ? seed.entities.join(', ') : 'none'}`,
		`- Tags: ${seed.tags.length > 0 ? seed.tags.map((t) => `#${t}`).join(' ') : 'none'}`,
		`- Degree: ${seed.degree} (${seed.outDegree} out, ${seed.inDegree} in)`,
	];

	if (seed.excerpt) {
		lines.push('', '## Focus Note Summary', '', seed.excerpt);
	}

	lines.push('', `## Outgoing 1-Hop Memories (${hood.outgoingOneHop.length})`);
	if (hood.outgoingOneHop.length === 0) {
		lines.push('', '_No outgoing 1-hop neighbors matching filter._');
	} else {
		lines.push('');
		for (const n of hood.outgoingOneHop) {
			const ent = n.entities.length > 0 ? ` | entities: ${n.entities.join(', ')}` : '';
			lines.push(`- **${n.title}** (\`${n.memoryType}\`, ${Math.round(n.confidence * 100)}%${ent}) — ${n.excerpt || n.path}`);
		}
	}

	lines.push('', `## Incoming 1-Hop Memories (${hood.incomingOneHop.length})`);
	if (hood.incomingOneHop.length === 0) {
		lines.push('', '_No incoming 1-hop neighbors matching filter._');
	} else {
		lines.push('');
		for (const n of hood.incomingOneHop) {
			const ent = n.entities.length > 0 ? ` | entities: ${n.entities.join(', ')}` : '';
			lines.push(`- **${n.title}** (\`${n.memoryType}\`, ${Math.round(n.confidence * 100)}%${ent}) — ${n.excerpt || n.path}`);
		}
	}

	return lines.join('\n');
}

function recencyScore(mtime: number, nowMs: number): number {
	if (mtime <= 0 || nowMs <= 0) return 0.5;
	const ageDays = Math.max(0, (nowMs - mtime) / (1000 * 60 * 60 * 24));
	return Math.exp(-ageDays / 90);
}

function hopWeight(hop: number): number {
	if (hop <= 0) return 1.0;
	if (hop === 1) return 0.7;
	if (hop === 2) return 0.45;
	return 0.25;
}

/** Pro: Packs a 2-to-3-hop subgraph within a strict token budget ranked by PageRank + degree + recency + confidence. */
export function packSubgraph(
	graph: MemoryGraph,
	seedId: string,
	options: SubgraphPackOptions,
): SubgraphPackResult {
	const maxHops = Math.max(1, Math.min(3, Math.floor(options.maxHops)));
	const tokenBudget = Math.max(100, Math.floor(options.tokenBudget));
	const nowMs = options.nowMs ?? Date.now();
	const filter = options.memoryTypeFilter ?? 'all';
	const maxExcerptChars = Math.max(80, options.includeExcerptChars ?? 280);
	const format = options.format ?? 'markdown';

	const hood = extractNeighborhood(graph, seedId, maxHops, filter);
	if (hood.nodeIds.length === 0) {
		return {
			seedId,
			maxHops,
			tokenBudget,
			tokensUsed: 0,
			candidateCount: 0,
			omittedCount: 0,
			nodes: [],
			edges: [],
		};
	}

	let maxPR = 0;
	let maxDeg = 0;
	for (const id of hood.nodeIds) {
		const n = graph.nodes[id]!;
		if (n.pageRank > maxPR) maxPR = n.pageRank;
		if (n.degree > maxDeg) maxDeg = n.degree;
	}

	const scored = hood.nodeIds.map((id) => {
		const node = graph.nodes[id]!;
		const hop = hood.hops[id] ?? maxHops;
		const normPR = maxPR > 0 ? node.pageRank / maxPR : 0;
		const normDeg = maxDeg > 0 ? node.degree / maxDeg : 0;
		const rec = recencyScore(node.mtime, nowMs);
		const composite =
			id === seedId
				? 1.0
				: Number(
						(
							0.3 * hopWeight(hop) +
							0.25 * normPR +
							0.15 * normDeg +
							0.15 * rec +
							0.15 * node.confidence
						).toFixed(4),
					);
		return { node, hop, score: composite };
	});

	scored.sort((a, b) => {
		if (a.node.id === seedId) return -1;
		if (b.node.id === seedId) return 1;
		return b.score - a.score || a.hop - b.hop || a.node.path.localeCompare(b.node.path);
	});

	const measurePack = (candidateNodes: PackedNode[], candidateIds: Set<string>): number => {
		const candidateEdges = hood.edges.filter((e) => candidateIds.has(e.from) && candidateIds.has(e.to));
		const draft: SubgraphPackResult = {
			seedId,
			maxHops,
			tokenBudget,
			tokensUsed: 0,
			candidateCount: scored.length,
			omittedCount: Math.max(0, scored.length - candidateNodes.length),
			nodes: candidateNodes,
			edges: candidateEdges,
		};
		const serialized = format === 'json' ? formatSubgraphJson(draft) : formatSubgraphMarkdown(draft);
		return estimateTokens(serialized);
	};

	const packed: PackedNode[] = [];
	const includedIds = new Set<string>();
	let tokensUsed = 0;

	for (const item of scored) {
		const fullExcerpt =
			item.node.excerpt.length > maxExcerptChars
				? `${item.node.excerpt.slice(0, maxExcerptChars - 1).trimEnd()}…`
				: item.node.excerpt;
		const isSeed = item.node.id === seedId;

		const fullCandidate: PackedNode = {
			node: item.node,
			hop: item.hop,
			score: item.score,
			tokensUsed: estimateTokens(`${item.node.title}\n${fullExcerpt}`),
			includedExcerpt: fullExcerpt,
			truncated: false,
		};

		const nextIds = new Set(includedIds);
		nextIds.add(item.node.id);
		const fullSerializedTokens = measurePack([...packed, fullCandidate], nextIds);

		if (fullSerializedTokens <= tokenBudget) {
			packed.push(fullCandidate);
			includedIds.add(item.node.id);
			tokensUsed = fullSerializedTokens;
			continue;
		}

		// Try trimming excerpt to fit cleanly within remaining budget (always keep seed).
		const emptyCandidate: PackedNode = {
			...fullCandidate,
			includedExcerpt: '',
			truncated: fullExcerpt.length > 0,
			tokensUsed: estimateTokens(item.node.title),
		};
		const emptySerializedTokens = measurePack([...packed, emptyCandidate], nextIds);
		if (isSeed || emptySerializedTokens <= tokenBudget) {
			let chosen = emptyCandidate;
			let chosenTotal = emptySerializedTokens;
			if (fullExcerpt.length > 0 && emptySerializedTokens < tokenBudget) {
				const spareChars = Math.max(0, (tokenBudget - emptySerializedTokens) * 4 - 8);
				if (spareChars >= 16) {
					const clipped = `${fullExcerpt.slice(0, Math.min(fullExcerpt.length, spareChars) - 1).trimEnd()}…`;
					const clippedCandidate: PackedNode = {
						...fullCandidate,
						includedExcerpt: clipped,
						truncated: true,
						tokensUsed: estimateTokens(`${item.node.title}\n${clipped}`),
					};
					const clippedTotal = measurePack([...packed, clippedCandidate], nextIds);
					if (clippedTotal <= tokenBudget) {
						chosen = clippedCandidate;
						chosenTotal = clippedTotal;
					}
				}
			}
			packed.push(chosen);
			includedIds.add(item.node.id);
			tokensUsed = chosenTotal;
		}
	}

	const packedEdges = hood.edges.filter((e) => includedIds.has(e.from) && includedIds.has(e.to));

	return {
		seedId,
		maxHops,
		tokenBudget,
		tokensUsed,
		candidateCount: scored.length,
		omittedCount: Math.max(0, scored.length - packed.length),
		nodes: packed,
		edges: packedEdges,
	};
}

/** Formats a packed subgraph as clean Markdown for LLM/agent context injection. */
export function formatSubgraphMarkdown(pack: SubgraphPackResult): string {
	const seedNode = pack.nodes[0]?.node;
	const lines: string[] = [
		`# Agent Memory Subgraph Pack: ${seedNode?.title ?? pack.seedId}`,
		'',
		`- Seed: \`${pack.seedId}\``,
		`- Max hops: ${pack.maxHops}`,
		`- Token budget: ${pack.tokensUsed} / ${pack.tokenBudget} tokens`,
		`- Included nodes: ${pack.nodes.length} of ${pack.candidateCount} (${pack.omittedCount} omitted)`,
		`- Edges: ${pack.edges.length}`,
		'',
		'## Ranked Memory Nodes',
		'',
	];

	for (const p of pack.nodes) {
		const ent = p.node.entities.length > 0 ? ` | entities: ${p.node.entities.join(', ')}` : '';
		const trunc = p.truncated ? ' [trimmed]' : '';
		lines.push(
			`### [Hop ${p.hop}] ${p.node.title} (\`${p.node.memoryType}\`, score ${p.score.toFixed(2)}, conf ${Math.round(p.node.confidence * 100)}%${ent})${trunc}`,
		);
		lines.push(`Path: \`${p.node.path}\` | PageRank: ${p.node.pageRank.toFixed(4)} | Degree: ${p.node.degree}`);
		if (p.includedExcerpt) {
			lines.push('', p.includedExcerpt);
		}
		lines.push('');
	}

	lines.push('## Relationships', '');
	if (pack.edges.length === 0) {
		lines.push('_No directed edges between included nodes._');
	} else {
		for (const e of pack.edges) {
			lines.push(`- \`${e.from}\` -> \`${e.to}\``);
		}
	}

	return lines.join('\n').trimEnd();
}

/** Formats a packed subgraph as machine-readable JSON for MCP / LLM tool injection. */
export function formatSubgraphJson(pack: SubgraphPackResult): string {
	const payload = {
		schema: 'agent-memory-graph/v1',
		seed: pack.seedId,
		maxHops: pack.maxHops,
		tokenBudget: pack.tokenBudget,
		tokensUsed: pack.tokensUsed,
		candidateCount: pack.candidateCount,
		omittedCount: pack.omittedCount,
		nodes: pack.nodes.map((p) => ({
			id: p.node.id,
			title: p.node.title,
			memoryType: p.node.memoryType,
			entities: p.node.entities,
			tags: p.node.tags,
			confidence: p.node.confidence,
			hop: p.hop,
			score: p.score,
			pageRank: p.node.pageRank,
			degree: p.node.degree,
			tokensUsed: p.tokensUsed,
			truncated: p.truncated,
			excerpt: p.includedExcerpt,
		})),
		edges: pack.edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind })),
	};
	return JSON.stringify(payload, null, 2);
}

/** Pro: Computes undirected connected components and Tarjan articulation / cross-type bridge notes. */
export function analyzeClustersAndBridges(graph: MemoryGraph): ClusterBridgeReport {
	const adj: Record<string, string[]> = {};
	for (const id of graph.nodeIds) {
		const n = graph.nodes[id]!;
		adj[id] = [...new Set<string>([...n.outgoing, ...n.incoming])].sort((a, b) => a.localeCompare(b));
	}

	const visited = new Set<string>();
	const components: string[][] = [];

	for (const startId of graph.nodeIds) {
		if (visited.has(startId)) continue;
		const comp: string[] = [];
		const q: string[] = [startId];
		visited.add(startId);
		let head = 0;
		while (head < q.length) {
			const cur = q[head++]!;
			comp.push(cur);
			for (const nb of adj[cur] ?? []) {
				if (!visited.has(nb)) {
					visited.add(nb);
					q.push(nb);
				}
			}
		}
		comp.sort((a, b) => a.localeCompare(b));
		components.push(comp);
	}

	// Iterative Tarjan articulation point algorithm (stack-safe on deep note chains)
	const disc = new Map<string, number>();
	const low = new Map<string, number>();
	const parent = new Map<string, string | null>();
	const articulation = new Set<string>();
	let timer = 0;

	for (const startId of graph.nodeIds) {
		if (disc.has(startId)) continue;
		parent.set(startId, null);
		const stack: Array<{ u: string; idx: number; children: number }> = [{ u: startId, idx: 0, children: 0 }];
		disc.set(startId, timer);
		low.set(startId, timer);
		timer += 1;

		while (stack.length > 0) {
			const frame = stack[stack.length - 1]!;
			const neighbors = adj[frame.u] ?? [];
			if (frame.idx < neighbors.length) {
				const v = neighbors[frame.idx]!;
				frame.idx += 1;
				if (!disc.has(v)) {
					frame.children += 1;
					parent.set(v, frame.u);
					disc.set(v, timer);
					low.set(v, timer);
					timer += 1;
					stack.push({ u: v, idx: 0, children: 0 });
				} else if (v !== parent.get(frame.u)) {
					low.set(frame.u, Math.min(low.get(frame.u)!, disc.get(v)!));
				}
			} else {
				stack.pop();
				const p = parent.get(frame.u);
				if (p === null) {
					if (frame.children > 1) articulation.add(frame.u);
				} else if (p !== undefined) {
					low.set(p, Math.min(low.get(p)!, low.get(frame.u)!));
					if (low.get(frame.u)! >= disc.get(p)!) {
						articulation.add(p);
					}
				}
			}
		}
	}

	const nodeCompSize = new Map<string, number>();
	for (const comp of components) {
		for (const id of comp) nodeCompSize.set(id, comp.length);
	}

	const clusters: MemoryCluster[] = components
		.filter((c) => c.length >= 2)
		.sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!))
		.map((comp, idx) => {
			const counts: Record<MemoryTypeOrUntyped, number> = {
				fact: 0,
				decision: 0,
				preference: 0,
				procedure: 0,
				episodic: 0,
				untyped: 0,
			};
			let hubId = comp[0]!;
			for (const id of comp) {
				const n = graph.nodes[id]!;
				counts[n.memoryType] += 1;
				const hub = graph.nodes[hubId]!;
				if (n.degree > hub.degree || (n.degree === hub.degree && n.pageRank > hub.pageRank)) {
					hubId = id;
				}
			}
			let dominant: MemoryTypeOrUntyped = 'untyped';
			let dominantCount = -1;
			for (const mt of [...MEMORY_TYPES, 'untyped' as const]) {
				if (counts[mt] > dominantCount) {
					dominantCount = counts[mt];
					dominant = mt;
				}
			}
			return {
				id: idx + 1,
				nodeIds: comp,
				size: comp.length,
				hubId,
				dominantMemoryType: dominant,
				memoryTypeCounts: counts,
			};
		});

	const bridges: BridgeNote[] = [];
	for (const id of graph.nodeIds) {
		const node = graph.nodes[id]!;
		if (node.degree < 2) continue;
		const isArt = articulation.has(id);
		const neighborTypes = new Set<MemoryTypeOrUntyped>();
		for (const nb of adj[id] ?? []) {
			const nbType = graph.nodes[nb]?.memoryType;
			if (nbType && nbType !== 'untyped') neighborTypes.add(nbType);
		}
		const isCrossType = neighborTypes.size >= 2;
		if (!isArt && !isCrossType) continue;

		const reasons: string[] = [];
		if (isArt) reasons.push('articulation point (separates cluster if removed)');
		if (isCrossType) reasons.push(`bridges ${[...neighborTypes].sort().join(' + ')} memories`);

		bridges.push({
			node,
			isArticulationPoint: isArt,
			connectedMemoryTypes: [...neighborTypes].sort(),
			componentSize: nodeCompSize.get(id) ?? 1,
			reason: reasons.join('; '),
		});
	}

	bridges.sort(
		(a, b) =>
			Number(b.isArticulationPoint) - Number(a.isArticulationPoint) ||
			b.node.degree - a.node.degree ||
			b.node.pageRank - a.node.pageRank ||
			a.node.path.localeCompare(b.node.path),
	);

	return {
		clusters,
		bridges,
		isolatedCount: components.filter((c) => c.length === 1).length,
	};
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Pro: Suggests high-signal missing links based on shared entities, unlinked mentions, tags, and common neighbors. */
export function suggestMissingLinks(
	graph: MemoryGraph,
	options: { limit?: number; rawBodies?: Readonly<Record<string, string>> } = {},
): MissingLinkSuggestion[] {
	const limit = Math.max(1, options.limit ?? 20);
	const adj = new Map<string, Set<string>>();
	for (const id of graph.nodeIds) {
		const n = graph.nodes[id]!;
		adj.set(id, new Set<string>([...n.outgoing, ...n.incoming]));
	}

	const pairScores = new Map<string, { a: string; b: string; score: number; reasons: string[] }>();

	const addSignal = (a: string, b: string, delta: number, reason: string): void => {
		if (a === b) return;
		if (adj.get(a)?.has(b)) return;
		const [first, second] = a < b ? [a, b] : [b, a];
		const key = `${first}\0${second}`;
		let entry = pairScores.get(key);
		if (!entry) {
			entry = { a: first, b: second, score: 0, reasons: [] };
			pairScores.set(key, entry);
		}
		entry.score += delta;
		if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
	};

	// 1. Shared entities
	for (const [entityKey, ids] of Object.entries(graph.entityIndex)) {
		if (ids.length < 2 || ids.length > 40) continue;
		for (let i = 0; i < ids.length; i++) {
			for (let j = i + 1; j < ids.length; j++) {
				addSignal(ids[i]!, ids[j]!, 0.55, `shared entity "${entityKey}"`);
			}
		}
	}

	// 2. Shared tags
	const tagIndex = new Map<string, string[]>();
	for (const id of graph.nodeIds) {
		for (const tag of graph.nodes[id]!.tags) {
			const list = tagIndex.get(tag) ?? [];
			list.push(id);
			tagIndex.set(tag, list);
		}
	}
	for (const [tag, ids] of tagIndex.entries()) {
		if (ids.length < 2 || ids.length > 40) continue;
		for (let i = 0; i < ids.length; i++) {
			for (let j = i + 1; j < ids.length; j++) {
				addSignal(ids[i]!, ids[j]!, 0.2, `shared tag #${tag}`);
			}
		}
	}

	// 3. Common 1-hop neighbors (triadic closure)
	for (const pivotId of graph.nodeIds) {
		const nbs = [...(adj.get(pivotId) ?? [])];
		if (nbs.length < 2 || nbs.length > 35) continue;
		const pivotTitle = graph.nodes[pivotId]!.title;
		for (let i = 0; i < nbs.length; i++) {
			for (let j = i + 1; j < nbs.length; j++) {
				addSignal(nbs[i]!, nbs[j]!, 0.25, `common neighbor [[${pivotTitle}]]`);
			}
		}
	}

	// 4. Unlinked title mentions in body or excerpt
	const searchableTitles = graph.nodeIds
		.map((id) => ({ id, title: graph.nodes[id]!.title }))
		.filter((x) => x.title.length >= 4);

	for (const sourceId of graph.nodeIds) {
		const text = (options.rawBodies?.[sourceId] ?? graph.nodes[sourceId]!.excerpt).toLowerCase();
		if (!text) continue;
		for (const target of searchableTitles) {
			if (target.id === sourceId || adj.get(sourceId)?.has(target.id)) continue;
			const needle = target.title.toLowerCase();
			if (!text.includes(needle)) continue;
			const re = new RegExp(`(?<![a-z0-9_])${escapeRegExp(needle)}(?![a-z0-9_])`, 'i');
			if (re.test(text)) {
				addSignal(sourceId, target.id, 0.45, `unlinked mention of "${target.title}"`);
			}
		}
	}

	const suggestions: MissingLinkSuggestion[] = [];
	for (const item of pairScores.values()) {
		if (item.score < 0.25) continue;
		suggestions.push({
			sourceId: item.a,
			targetId: item.b,
			sourceTitle: graph.nodes[item.a]!.title,
			targetTitle: graph.nodes[item.b]!.title,
			score: Number(Math.min(1, item.score).toFixed(3)),
			reasons: item.reasons.slice(0, 4),
		});
	}

	suggestions.sort(
		(a, b) =>
			b.score - a.score ||
			a.sourceId.localeCompare(b.sourceId) ||
			a.targetId.localeCompare(b.targetId),
	);
	return suggestions.slice(0, limit);
}

/** Pro: Exports the active note's N-hop subgraph as a valid JSON Canvas 1.0 document. */
export function buildCanvasSubgraph(
	graph: MemoryGraph,
	seedId: string,
	maxHops = 2,
	memoryTypeFilter: MemoryTypeFilter = 'all',
): CanvasDocument {
	const hood = extractNeighborhood(graph, seedId, maxHops, memoryTypeFilter);
	if (hood.nodeIds.length === 0) return { nodes: [], edges: [] };

	const byHop = new Map<number, string[]>();
	for (const id of hood.nodeIds) {
		const hop = hood.hops[id] ?? 1;
		const bucket = byHop.get(hop) ?? [];
		bucket.push(id);
		byHop.set(hop, bucket);
	}

	const canvasNodes: CanvasFileNode[] = [];
	const idToCanvasId = new Map<string, string>();
	const width = 280;
	const height = 140;

	let idx = 1;
	for (const [hop, ids] of [...byHop.entries()].sort((a, b) => a[0] - b[0])) {
		const radius = hop === 0 ? 0 : hop * 420;
		const count = ids.length;
		for (let i = 0; i < count; i++) {
			const noteId = ids[i]!;
			const node = graph.nodes[noteId]!;
			const angle = count > 0 ? (2 * Math.PI * i) / count - Math.PI / 2 : 0;
			const x = hop === 0 ? -Math.round(width / 2) : Math.round(Math.cos(angle) * radius - width / 2);
			const y = hop === 0 ? -Math.round(height / 2) : Math.round(Math.sin(angle) * radius - height / 2);
			const canvasId = `amg-node-${idx++}`;
			idToCanvasId.set(noteId, canvasId);
			const color = MEMORY_TYPE_CANVAS_COLOR[node.memoryType];
			const entry: CanvasFileNode = {
				id: canvasId,
				type: 'file',
				file: node.path,
				x,
				y,
				width,
				height,
			};
			if (color) entry.color = color;
			canvasNodes.push(entry);
		}
	}

	const canvasEdges: CanvasEdge[] = [];
	let edgeIdx = 1;
	for (const edge of hood.edges) {
		const fromNode = idToCanvasId.get(edge.from);
		const toNode = idToCanvasId.get(edge.to);
		if (!fromNode || !toNode) continue;
		canvasEdges.push({
			id: `amg-edge-${edgeIdx++}`,
			fromNode,
			toNode,
		});
	}

	return { nodes: canvasNodes, edges: canvasEdges };
}

// Golden vector evaluator for packages/spec/vectors/agent-memory-graph.json
export type MemoryGraphVectorCase =
	| {
			op: 'build';
			notes: RawNoteInput[];
	  }
	| {
			op: 'neighborhood';
			notes: RawNoteInput[];
			seedId: string;
			maxHops: number;
			memoryTypeFilter?: MemoryTypeFilter;
	  }
	| {
			op: 'pack';
			notes: RawNoteInput[];
			seedId: string;
			maxHops: number;
			tokenBudget: number;
			nowMs: number;
	  }
	| {
			op: 'clusters';
			notes: RawNoteInput[];
	  }
	| {
			op: 'missingLinks';
			notes: RawNoteInput[];
	  }
	| {
			op: 'canvas';
			notes: RawNoteInput[];
			seedId: string;
			maxHops: number;
	  };

export function evaluateMemoryGraphCase(input: MemoryGraphVectorCase): unknown {
	const graph = buildMemoryGraph(input.notes);
	if (input.op === 'build') {
		return {
			nodeCount: graph.stats.nodeCount,
			edgeCount: graph.stats.edgeCount,
			orphanCount: graph.stats.orphanCount,
			topHubId: findHubs(graph, { limit: 1 })[0]?.node.id ?? null,
			orphanIds: findOrphans(graph).map((n) => n.id),
		};
	}
	if (input.op === 'neighborhood') {
		const hood = extractNeighborhood(graph, input.seedId, input.maxHops, input.memoryTypeFilter ?? 'all');
		return {
			nodeIds: hood.nodeIds,
			hops: hood.hops,
			edgeCount: hood.edges.length,
		};
	}
	if (input.op === 'pack') {
		const pack = packSubgraph(graph, input.seedId, {
			maxHops: input.maxHops,
			tokenBudget: input.tokenBudget,
			nowMs: input.nowMs,
		});
		return {
			withinBudget: pack.tokensUsed <= pack.tokenBudget,
			seedFirst: pack.nodes[0]?.node.id === input.seedId,
			includedIds: pack.nodes.map((n) => n.node.id),
			omittedCount: pack.omittedCount,
		};
	}
	if (input.op === 'clusters') {
		const report = analyzeClustersAndBridges(graph);
		return {
			clusterSizes: report.clusters.map((c) => c.size),
			articulationIds: report.bridges.filter((b) => b.isArticulationPoint).map((b) => b.node.id),
			isolatedCount: report.isolatedCount,
		};
	}
	if (input.op === 'missingLinks') {
		const suggestions = suggestMissingLinks(graph, { limit: 5 });
		return {
			topPair: suggestions[0] ? [suggestions[0].sourceId, suggestions[0].targetId] : null,
			suggestionCount: suggestions.length,
		};
	}
	const canvas = buildCanvasSubgraph(graph, input.seedId, input.maxHops);
	return {
		nodeCount: canvas.nodes.length,
		edgeCount: canvas.edges.length,
		files: canvas.nodes.map((n) => n.file),
		colors: canvas.nodes.map((n) => n.color ?? null),
	};
}
