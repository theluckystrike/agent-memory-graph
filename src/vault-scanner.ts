// Thin Obsidian vault adapter that reads Markdown files into the pure-TS MemoryGraph engine.
import { normalizePath, TFile, type App } from 'obsidian';
import {
	buildCanvasSubgraph,
	buildMemoryGraph,
	parseFrontmatterAndBody,
	type MemoryGraph,
	type MemoryTypeFilter,
	type RawNoteInput,
} from './graph';

export interface VaultScanResult {
	graph: MemoryGraph;
	rawBodies: Record<string, string>;
}

/** Scans Markdown files in the vault (respecting optional excluded folder prefixes) and builds the MemoryGraph. */
export async function scanVaultMemoryGraph(
	app: App,
	excludedFolders: readonly string[] = [],
): Promise<VaultScanResult> {
	const files = app.vault.getMarkdownFiles();
	const normalizedExcludes = excludedFolders
		.map((f) => normalizePath(f.trim()).replace(/\/+$/, ''))
		.filter((f) => f.length > 0);

	const inputs: RawNoteInput[] = [];
	const rawBodies: Record<string, string> = {};

	for (const file of files) {
		const path = file.path;
		if (
			normalizedExcludes.some(
				(prefix) => path === prefix || path.startsWith(`${prefix}/`),
			)
		) {
			continue;
		}
		try {
			const content = await app.vault.cachedRead(file);
			inputs.push({
				path,
				content,
				mtime: file.stat?.mtime ?? 0,
			});
			rawBodies[path] = parseFrontmatterAndBody(content).body;
		} catch {
			// Skip unreadable files without crashing vault scan.
		}
	}

	return {
		graph: buildMemoryGraph(inputs),
		rawBodies,
	};
}

/** Ensures a folder path exists in the vault before writing an exported canvas file. */
async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
	const clean = normalizePath(folderPath.trim());
	if (!clean || clean === '.' || clean === '/') return;
	const parts = clean.split('/').filter((p) => p.length > 0);
	let current = '';
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		const existing = app.vault.getAbstractFileByPath(current);
		if (!existing) {
			try {
				await app.vault.createFolder(current);
			} catch {
				// Folder may already exist on disk.
			}
		}
	}
}

/** Resolves a non-colliding .canvas path so existing user canvases are never silently overwritten. */
export function resolveUniqueCanvasPath(
	folder: string,
	baseTitle: string,
	maxHops: number,
	exists: (path: string) => boolean,
): string {
	const prefix = folder && folder !== '.' && folder !== '/' ? `${folder}/` : '';
	const initial = normalizePath(`${prefix}${baseTitle} (${maxHops}-hop).canvas`);
	if (!exists(initial)) return initial;
	for (let suffix = 2; suffix < 1000; suffix++) {
		const candidate = normalizePath(`${prefix}${baseTitle} (${maxHops}-hop) ${suffix}.canvas`);
		if (!exists(candidate)) return candidate;
	}
	return normalizePath(`${prefix}${baseTitle} (${maxHops}-hop) ${Date.now()}.canvas`);
}

/** Writes the active note's N-hop subgraph to a new Obsidian .canvas file and returns the TFile. */
export async function exportSubgraphCanvasFile(
	app: App,
	graph: MemoryGraph,
	seedId: string,
	options: {
		exportFolder: string;
		maxHops: number;
		memoryTypeFilter: MemoryTypeFilter;
	},
): Promise<TFile> {
	const seed = graph.nodes[seedId];
	const baseTitle = (seed?.title ?? 'memory-subgraph')
		.replace(/[\\/:*?"<>|]+/g, '-')
		.trim() || 'memory-subgraph';

	const folder = normalizePath(options.exportFolder.trim());
	if (folder && folder !== '.' && folder !== '/') {
		await ensureFolderExists(app, folder);
	}

	const targetPath = resolveUniqueCanvasPath(
		folder,
		baseTitle,
		options.maxHops,
		(p) => app.vault.getAbstractFileByPath(p) !== null,
	);

	const canvasDoc = buildCanvasSubgraph(graph, seedId, options.maxHops, options.memoryTypeFilter);
	const json = JSON.stringify(canvasDoc, null, 2);

	return app.vault.create(targetPath, json);
}
