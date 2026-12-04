import { Modal, Notice, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { WHAT_PRO_TITLE, createGitHubSponsors } from './license/github-obsidian';
import { setupHello, type HelloController } from './hello/index';
import {
	buildMemoryGraph,
	formatOneHopContext,
	type MemoryGraph,
	type MemoryTypeFilter,
} from './graph';
import { ClusterBridgeModal, MissingLinksModal, SubgraphPackerModal } from './modals';
import { SPONSORS, bindPro, bindWhatPro, isPro, proNotice, resetPro } from './pro';
import {
	AgentMemoryGraphSettingTab,
	DEFAULT_SETTINGS,
	normalizeSettings,
	parseExcludedFolders,
	type AgentMemoryGraphSettings,
} from './settings';
import { exportSubgraphCanvasFile, scanVaultMemoryGraph } from './vault-scanner';
import { MemoryGraphView, VIEW_TYPE_MEMORY_GRAPH } from './view';
import { openWhatPro } from './what-pro';
import WHATS_NEW from './whats-new.json';

/** How often to ask the license state whether a check is due. Sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
const REFRESH_DEBOUNCE_MS = 350;

export default class AgentMemoryGraphPlugin extends Plugin {
	settings: AgentMemoryGraphSettings = normalizeSettings(DEFAULT_SETTINGS);
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	hello: HelloController | null = null;
	graph: MemoryGraph = buildMemoryGraph([]);
	rawBodies: Record<string, string> = {};
	lastExportedContext = '';
	readonly openModals = new Set<Modal>();
	private settingTab: AgentMemoryGraphSettingTab | null = null;
	private refreshTimer: number | null = null;
	private refreshSeq = 0;
	private disposed = false;

	trackModal(modal: Modal): void {
		this.openModals.add(modal);
	}

	untrackModal(modal: Modal): void {
		this.openModals.delete(modal);
	}

	async onload(): Promise<void> {
		this.disposed = false;
		// First: "What's new" reads its state before settings load.
		this.hello = setupHello(this, WHATS_NEW);
		await this.loadSettings();

		// No request here: a request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		bindWhatPro(() => this.openWhatPro());
		this.register(
			pro.onChange(() => {
				this.settingTab?.update();
				this.refreshViews();
			}),
		);

		this.settingTab = new AgentMemoryGraphSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.registerView(VIEW_TYPE_MEMORY_GRAPH, (leaf) => new MemoryGraphView(leaf, this));

		this.addRibbonIcon('git-fork', 'Open Agent Memory Graph panel', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-memory-graph-panel',
			name: 'Open memory graph side panel',
			callback: () => {
				void this.activateView();
			},
		});

		this.addCommand({
			id: 'copy-one-hop-context',
			name: 'Copy 1-hop entity context for active note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) {
					void this.copyOneHopContext(file.path, this.currentViewFilter());
				}
				return true;
			},
		});

		this.addCommand({
			id: 'refresh-memory-graph',
			name: 'Refresh memory graph index',
			callback: () => {
				void this.refreshGraph().then(() => {
					new Notice(
						`Memory graph refreshed: ${this.graph.stats.nodeCount} notes, ${this.graph.stats.edgeCount} links.`,
					);
				});
			},
		});

		this.addCommand({
			id: 'pack-subgraph',
			name: 'Pack 2-to-3-hop token-budgeted subgraph (Pro)',
			callback: () => {
				void this.openSubgraphPackerModal(undefined, this.currentViewFilter());
			},
		});

		this.addCommand({
			id: 'analyze-clusters-bridges',
			name: 'Analyze memory clusters and bridge notes (Pro)',
			callback: () => {
				void this.openClusterBridgeModal();
			},
		});

		this.addCommand({
			id: 'missing-link-report',
			name: 'Generate missing-link suggestion report (Pro)',
			callback: () => {
				void this.openMissingLinksModal();
			},
		});

		this.addCommand({
			id: 'export-subgraph-canvas',
			name: 'Export active subgraph to Obsidian Canvas (Pro)',
			callback: () => {
				void this.exportActiveSubgraphCanvas(undefined, this.currentViewFilter());
			},
		});

		this.addCommand({
			id: 'what-pro-adds',
			name: WHAT_PRO_TITLE,
			callback: () => {
				this.openWhatPro();
			},
		});

		// Reactive vault & workspace updates
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', () => {
				this.refreshViews();
			}),
		);
		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				if (file instanceof TFile && file.extension === 'md') this.scheduleRefresh();
			}),
		);
		this.registerEvent(
			this.app.vault.on('create', (file) => {
				if (file instanceof TFile && file.extension === 'md') this.scheduleRefresh();
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				if (file instanceof TFile && file.extension === 'md') this.scheduleRefresh();
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file) => {
				if (file instanceof TFile && file.extension === 'md') this.scheduleRefresh();
			}),
		);

		this.app.workspace.onLayoutReady(() => {
			if (this.disposed) return;
			void this.refreshGraph();
			void pro.refresh();
		});

		this.registerInterval(
			window.setInterval(() => {
				if (!this.disposed) void pro.refresh();
			}, PRO_TICK_MS),
		);
	}

	onunload(): void {
		this.disposed = true;
		if (this.refreshTimer !== null) {
			window.clearTimeout(this.refreshTimer);
			this.refreshTimer = null;
		}
		for (const modal of [...this.openModals]) {
			modal.close();
		}
		this.openModals.clear();
		resetPro();
		this.pro = null;
		this.settingTab = null;
	}

	openWhatPro(): void {
		openWhatPro(this.app, this.pro, this.manifest.id, this.manifest.name);
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Partial<AgentMemoryGraphSettings> | null;
		this.settings = normalizeSettings(saved);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	scheduleRefresh(): void {
		if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			if (!this.disposed) void this.refreshGraph();
		}, REFRESH_DEBOUNCE_MS);
	}

	async refreshGraph(): Promise<void> {
		const seq = ++this.refreshSeq;
		const excluded = parseExcludedFolders(this.settings.excludedFolders);
		const scanned = await scanVaultMemoryGraph(this.app, excluded);
		if (this.disposed || seq !== this.refreshSeq) return;
		this.graph = scanned.graph;
		this.rawBodies = scanned.rawBodies;
		this.refreshViews();
	}

	refreshViews(): void {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MEMORY_GRAPH);
		for (const leaf of leaves) {
			if (leaf.view instanceof MemoryGraphView) {
				leaf.view.render();
			}
		}
	}

	private currentViewFilter(): MemoryTypeFilter {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MEMORY_GRAPH);
		const first = leaves[0]?.view;
		if (first instanceof MemoryGraphView) return first.getMemoryFilter();
		return 'all';
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_MEMORY_GRAPH)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			if (leaf) {
				await leaf.setViewState({ type: VIEW_TYPE_MEMORY_GRAPH, active: true });
			}
		}
		if (leaf) {
			await workspace.revealLeaf(leaf);
		}
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		} else {
			this.refreshViews();
		}
	}

	async copyOneHopContext(seedId?: string, memoryTypeFilter: MemoryTypeFilter = 'all'): Promise<string> {
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		}
		const targetId = seedId ?? this.app.workspace.getActiveFile()?.path ?? this.graph.nodeIds[0];
		if (!targetId || !this.graph.nodes[targetId]) {
			new Notice('Open a Markdown note to copy its 1-hop entity context.');
			return '';
		}
		const md = formatOneHopContext(this.graph, targetId, memoryTypeFilter);
		this.lastExportedContext = md;
		try {
			await navigator.clipboard.writeText(md);
			new Notice('1-hop entity context copied to clipboard.');
		} catch {
			new Notice('1-hop entity context generated (clipboard unavailable).');
		}
		return md;
	}

	requireProSubgraphPacker(): boolean {
		if (isPro()) return true;
		proNotice('Token-budgeted 2-to-3-hop subgraph packer');
		return false;
	}

	requireProClusterBridge(): boolean {
		if (isPro()) return true;
		proNotice('Cluster and bridge-note analyzer');
		return false;
	}

	requireProMissingLinks(): boolean {
		if (isPro()) return true;
		proNotice('Missing-link suggestion report');
		return false;
	}

	requireProCanvasExport(): boolean {
		if (isPro()) return true;
		proNotice('Obsidian Canvas subgraph export');
		return false;
	}

	async openSubgraphPackerModal(seedId?: string, memoryTypeFilter: MemoryTypeFilter = 'all'): Promise<void> {
		if (!this.requireProSubgraphPacker()) return;
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		}
		if (this.disposed) return;
		const activeFile = this.app.workspace.getActiveFile();
		const targetId = seedId ?? (activeFile && activeFile.extension === 'md' ? activeFile.path : this.graph.nodeIds[0]);
		if (!targetId || !this.graph.nodes[targetId]) {
			new Notice('Open an indexed Markdown note to pack its subgraph.');
			return;
		}
		new SubgraphPackerModal(this.app, this, targetId, memoryTypeFilter).open();
	}

	async openClusterBridgeModal(): Promise<void> {
		if (!this.requireProClusterBridge()) return;
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		}
		if (this.disposed) return;
		new ClusterBridgeModal(this.app, this).open();
	}

	async openMissingLinksModal(): Promise<void> {
		if (!this.requireProMissingLinks()) return;
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		}
		if (this.disposed) return;
		new MissingLinksModal(this.app, this).open();
	}

	async exportActiveSubgraphCanvas(
		seedId?: string,
		memoryTypeFilter: MemoryTypeFilter = 'all',
	): Promise<TFile | null> {
		if (!this.requireProCanvasExport()) return null;
		if (this.graph.stats.nodeCount === 0) {
			await this.refreshGraph();
		}
		if (this.disposed) return null;
		const activeFile = this.app.workspace.getActiveFile();
		const targetId = seedId ?? (activeFile && activeFile.extension === 'md' ? activeFile.path : this.graph.nodeIds[0]);
		if (!targetId || !this.graph.nodes[targetId]) {
			new Notice('Open an indexed Markdown note to export its subgraph to Canvas.');
			return null;
		}
		try {
			const file = await exportSubgraphCanvasFile(this.app, this.graph, targetId, {
				exportFolder: this.settings.canvasExportFolder,
				maxHops: this.settings.defaultPackHops,
				memoryTypeFilter,
			});
			new Notice(`Exported subgraph canvas to ${file.path}.`);
			return file;
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'Unknown write error';
			new Notice(`Could not export subgraph canvas: ${msg}`);
			return null;
		}
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
