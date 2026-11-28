import { ItemView, TFile, type WorkspaceLeaf } from 'obsidian';
import {
	MEMORY_TYPES,
	extractNeighborhood,
	findHubs,
	findOrphans,
	type MemoryNode,
	type MemoryTypeFilter,
} from './graph';
import { isPro, renderProUpgradeCard } from './pro';
import type AgentMemoryGraphPlugin from './main';

export const VIEW_TYPE_MEMORY_GRAPH = 'agent-memory-graph-view';

type PanelTab = 'neighborhood' | 'hubs' | 'orphans';

export class MemoryGraphView extends ItemView {
	private plugin: AgentMemoryGraphPlugin;
	private activeTab: PanelTab = 'neighborhood';
	private memoryFilter: MemoryTypeFilter = 'all';
	private pinnedNoteId: string | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: AgentMemoryGraphPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_MEMORY_GRAPH;
	}

	getDisplayText(): string {
		return 'Agent Memory Graph';
	}

	getIcon(): string {
		return 'git-fork';
	}

	async onOpen(): Promise<void> {
		if (this.plugin.graph.stats.nodeCount === 0) {
			await this.plugin.refreshGraph();
		} else {
			this.render();
		}
	}

	onClose(): Promise<void> {
		this.contentEl.empty();
		return Promise.resolve();
	}

	getMemoryFilter(): MemoryTypeFilter {
		return this.memoryFilter;
	}

	setMemoryFilter(filter: MemoryTypeFilter): void {
		this.memoryFilter = filter;
		this.render();
	}

	setActiveTab(tab: PanelTab): void {
		this.activeTab = tab;
		this.render();
	}

	private resolveFocusState(): { focusId: string | null; excludedPath: string | null } {
		const graph = this.plugin.graph;
		if (this.pinnedNoteId && graph.nodes[this.pinnedNoteId]) {
			return { focusId: this.pinnedNoteId, excludedPath: null };
		}
		const activeFile = this.app.workspace.getActiveFile();
		if (activeFile && activeFile.extension === 'md') {
			if (graph.nodes[activeFile.path]) {
				return { focusId: activeFile.path, excludedPath: null };
			}
			// Active Markdown note is outside the indexed graph (e.g. inside an excluded folder).
			return { focusId: null, excludedPath: activeFile.path };
		}
		return { focusId: graph.nodeIds[0] ?? null, excludedPath: null };
	}

	private async openNoteByPath(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			await this.app.workspace.getLeaf(false).openFile(file);
		}
	}

	render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass('amg-view');

		const graph = this.plugin.graph;
		const { focusId, excludedPath } = this.resolveFocusState();
		const focusNode = focusId ? graph.nodes[focusId] ?? null : null;

		// Top bar: vault stats + actions
		const topBar = root.createDiv({ cls: 'amg-topbar' });
		topBar.createSpan({
			cls: 'amg-stats',
			text: `${graph.stats.nodeCount} notes · ${graph.stats.edgeCount} links · ${graph.stats.orphanCount} orphans`,
		});
		const topActions = topBar.createDiv({ cls: 'amg-topbar-actions' });

		if (focusNode) {
			const isPinned = this.pinnedNoteId === focusNode.id;
			const pinBtn = topActions.createEl('button', {
				cls: isPinned ? 'amg-btn-small amg-btn-active' : 'amg-btn-small',
				text: isPinned ? 'Unpin' : 'Pin',
				attr: { type: 'button', 'aria-label': isPinned ? 'Unpin focus note' : 'Pin focus note' },
			});
			pinBtn.addEventListener('click', () => {
				this.pinnedNoteId = isPinned ? null : focusNode.id;
				this.render();
			});
		}

		const refreshBtn = topActions.createEl('button', {
			cls: 'amg-btn-small',
			text: 'Refresh',
			attr: { type: 'button', 'aria-label': 'Rebuild memory graph' },
		});
		refreshBtn.addEventListener('click', () => {
			void this.plugin.refreshGraph();
		});

		// Focus note card + 1-click Copy 1-Hop Entity Context
		if (focusNode) {
			const focusCard = root.createDiv({ cls: 'amg-focus-card' });
			const focusHeader = focusCard.createDiv({ cls: 'amg-focus-header' });
			focusHeader.createSpan({ cls: 'amg-focus-title', text: focusNode.title });
			focusHeader.createSpan({
				cls: `amg-type-badge amg-type-${focusNode.memoryType}`,
				text: focusNode.memoryType,
			});

			const metaRow = focusCard.createDiv({ cls: 'amg-focus-meta' });
			metaRow.createSpan({
				text: `Confidence ${Math.round(focusNode.confidence * 100)}% · ${focusNode.degree} links (${focusNode.outDegree} out, ${focusNode.inDegree} in)`,
			});

			if (focusNode.entities.length > 0) {
				const entRow = focusCard.createDiv({ cls: 'amg-entity-row' });
				for (const ent of focusNode.entities.slice(0, 6)) {
					entRow.createSpan({ cls: 'amg-entity-pill', text: ent });
				}
			}

			const actionRow = focusCard.createDiv({ cls: 'amg-focus-actions' });
			const copyBtn = actionRow.createEl('button', {
				cls: 'amg-btn-primary',
				text: 'Copy 1-hop entity context',
				attr: { type: 'button' },
			});
			copyBtn.addEventListener('click', () => {
				void this.plugin.copyOneHopContext(focusNode.id, this.memoryFilter);
			});
		} else if (excludedPath) {
			const excludedCard = root.createDiv({ cls: 'amg-focus-card' });
			excludedCard.createDiv({ cls: 'amg-focus-title', text: 'Note excluded from graph' });
			excludedCard.createDiv({
				cls: 'amg-focus-meta',
				text: `${excludedPath} is in an excluded folder. Update Excluded folders in Settings to index it.`,
			});
		} else {
			root.createDiv({
				cls: 'amg-empty',
				text: 'Open or create a Markdown note to inspect its entity and memory graph.',
			});
		}

		// Memory type filter pills
		const filterBar = root.createDiv({ cls: 'amg-filter-bar' });
		const filters: MemoryTypeFilter[] = ['all', ...MEMORY_TYPES];
		for (const f of filters) {
			const count =
				f === 'all'
					? graph.stats.nodeCount
					: graph.stats.memoryTypeCounts[f];
			const pill = filterBar.createEl('button', {
				cls: this.memoryFilter === f ? 'amg-filter-pill amg-filter-active' : 'amg-filter-pill',
				text: `${f} (${count})`,
				attr: { type: 'button', 'data-filter': f },
			});
			pill.addEventListener('click', () => {
				this.memoryFilter = f;
				this.render();
			});
		}

		// Section tabs: 1-Hop | Hubs | Orphans
		const tabBar = root.createDiv({ cls: 'amg-tabs' });
		const tabDefs: Array<{ id: PanelTab; label: string }> = [
			{ id: 'neighborhood', label: '1-hop' },
			{ id: 'hubs', label: 'Hubs' },
			{ id: 'orphans', label: 'Orphans' },
		];
		for (const t of tabDefs) {
			const btn = tabBar.createEl('button', {
				cls: this.activeTab === t.id ? 'amg-tab amg-tab-active' : 'amg-tab',
				text: t.label,
				attr: { type: 'button', 'data-tab': t.id },
			});
			btn.addEventListener('click', () => {
				this.activeTab = t.id;
				this.render();
			});
		}

		const body = root.createDiv({ cls: 'amg-list-body' });
		if (this.activeTab === 'neighborhood') {
			this.renderNeighborhood(body, focusNode);
		} else if (this.activeTab === 'hubs') {
			this.renderHubs(body);
		} else {
			this.renderOrphans(body);
		}

		// Pro tools bar
		const proSection = root.createDiv({ cls: 'amg-pro-tools' });
		const proHeader = proSection.createDiv({ cls: 'amg-section-title' });
		proHeader.setText(isPro() ? 'Graph tools' : 'Graph tools (Pro)');

		const proBtns = proSection.createDiv({ cls: 'amg-pro-btn-grid' });
		const makeProBtn = (label: string, onClick: () => void, disabled = false): void => {
			const btn = proBtns.createEl('button', {
				cls: 'amg-btn-secondary',
				text: label,
				attr: { type: 'button' },
			});
			if (disabled) btn.disabled = true;
			btn.addEventListener('click', onClick);
		};

		makeProBtn(
			'Pack 2-3 hop subgraph',
			() => {
				void this.plugin.openSubgraphPackerModal(focusNode?.id ?? undefined, this.memoryFilter);
			},
			excludedPath !== null && focusNode === null,
		);
		makeProBtn('Clusters & bridges', () => {
			void this.plugin.openClusterBridgeModal();
		});
		makeProBtn('Missing links', () => {
			void this.plugin.openMissingLinksModal();
		});
		makeProBtn(
			'Export .canvas',
			() => {
				void this.plugin.exportActiveSubgraphCanvas(focusNode?.id ?? undefined, this.memoryFilter);
			},
			excludedPath !== null && focusNode === null,
		);

		renderProUpgradeCard(
			root,
			'side-panel',
			'Unlock multi-hop packing & graph analytics',
			'Pack 2-to-3-hop token-budgeted Markdown or JSON subgraphs, detect bridge notes and missing links, and export Obsidian Canvas graphs.',
			() => this.plugin.openWhatPro(),
		);
	}

	private renderNeighborhood(container: HTMLElement, focusNode: MemoryNode | null): void {
		if (!focusNode) {
			container.createDiv({ cls: 'amg-empty', text: 'No active note selected.' });
			return;
		}
		const hood = extractNeighborhood(this.plugin.graph, focusNode.id, 1, this.memoryFilter);

		this.renderNodeGroup(container, `Outgoing (${hood.outgoingOneHop.length})`, hood.outgoingOneHop);
		this.renderNodeGroup(container, `Incoming (${hood.incomingOneHop.length})`, hood.incomingOneHop);
	}

	private renderNodeGroup(container: HTMLElement, heading: string, nodes: MemoryNode[]): void {
		container.createDiv({ cls: 'amg-group-heading', text: heading });
		if (nodes.length === 0) {
			container.createDiv({ cls: 'amg-empty-inline', text: 'No matching notes.' });
			return;
		}
		for (const node of nodes) {
			this.renderNodeRow(container, node, `${Math.round(node.confidence * 100)}% · deg ${node.degree}`);
		}
	}

	private renderHubs(container: HTMLElement): void {
		const hubs = findHubs(this.plugin.graph, {
			limit: this.plugin.settings.hubLimit,
			minDegree: 1,
			memoryTypeFilter: this.memoryFilter,
		});
		if (hubs.length === 0) {
			container.createDiv({ cls: 'amg-empty-inline', text: 'No linked hub notes match this filter.' });
			return;
		}
		for (const h of hubs) {
			this.renderNodeRow(
				container,
				h.node,
				`deg ${h.node.degree} · PR ${h.node.pageRank.toFixed(3)}`,
			);
		}
	}

	private renderOrphans(container: HTMLElement): void {
		const orphans = findOrphans(this.plugin.graph, {
			limit: 50,
			memoryTypeFilter: this.memoryFilter,
		});
		if (orphans.length === 0) {
			container.createDiv({ cls: 'amg-empty-inline', text: 'No orphan memories found for this filter.' });
			return;
		}
		for (const node of orphans) {
			this.renderNodeRow(container, node, `0 links · ${Math.round(node.confidence * 100)}%`);
		}
	}

	private renderNodeRow(container: HTMLElement, node: MemoryNode, detail: string): void {
		const row = container.createEl('button', {
			cls: 'amg-node-row',
			attr: { type: 'button', 'data-path': node.path },
		});
		const main = row.createDiv({ cls: 'amg-node-main' });
		main.createSpan({ cls: 'amg-node-title', text: node.title });
		main.createSpan({ cls: `amg-type-badge amg-type-${node.memoryType}`, text: node.memoryType });
		row.createDiv({ cls: 'amg-node-detail', text: detail });
		if (node.entities.length > 0) {
			const entRow = row.createDiv({ cls: 'amg-entity-row' });
			for (const ent of node.entities.slice(0, 3)) {
				entRow.createSpan({ cls: 'amg-entity-pill', text: ent });
			}
		}
		row.addEventListener('click', () => {
			void this.openNoteByPath(node.path);
		});
	}
}
