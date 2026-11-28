import { Modal, Notice, TFile, type App } from 'obsidian';
import {
	MEMORY_TYPES,
	analyzeClustersAndBridges,
	formatSubgraphJson,
	formatSubgraphMarkdown,
	packSubgraph,
	suggestMissingLinks,
	type MemoryTypeFilter,
} from './graph';
import type { PackOutputFormat } from './settings';
import type AgentMemoryGraphPlugin from './main';

async function copyToClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

export class SubgraphPackerModal extends Modal {
	private plugin: AgentMemoryGraphPlugin;
	private seedId: string;
	private maxHops: number;
	private tokenBudget: number;
	private format: PackOutputFormat;
	private memoryFilter: MemoryTypeFilter;
	private previewEl: HTMLTextAreaElement | null = null;
	private statsEl: HTMLElement | null = null;
	private lastOutput = '';

	constructor(
		app: App,
		plugin: AgentMemoryGraphPlugin,
		seedId: string,
		memoryFilter: MemoryTypeFilter = 'all',
	) {
		super(app);
		this.plugin = plugin;
		this.seedId = seedId;
		this.maxHops = plugin.settings.defaultPackHops;
		this.tokenBudget = plugin.settings.defaultTokenBudget;
		this.format = plugin.settings.defaultPackFormat;
		this.memoryFilter = memoryFilter;
	}

	onOpen(): void {
		this.plugin.trackModal(this);
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('amg-modal');

		contentEl.createEl('h2', { text: 'Token-budgeted subgraph packer' });

		const controls = contentEl.createDiv({ cls: 'amg-modal-controls' });

		// Hops selector
		const hopsWrap = controls.createDiv({ cls: 'amg-field' });
		hopsWrap.createEl('label', { text: 'Hop radius' });
		const hopsSelect = hopsWrap.createEl('select');
		for (const h of [2, 3]) {
			const opt = hopsSelect.createEl('option', { value: String(h), text: `${h} hops` });
			if (h === this.maxHops) opt.selected = true;
		}
		hopsSelect.addEventListener('change', () => {
			this.maxHops = Number.parseInt(hopsSelect.value, 10) || 2;
			this.recompute();
		});

		// Token budget input
		const budgetWrap = controls.createDiv({ cls: 'amg-field' });
		budgetWrap.createEl('label', { text: 'Token budget' });
		const budgetInput = budgetWrap.createEl('input', {
			type: 'number',
			value: String(this.tokenBudget),
			attr: { min: '200', max: '32000', step: '100' },
		});
		budgetInput.addEventListener('change', () => {
			const parsed = Number.parseInt(budgetInput.value, 10);
			if (Number.isFinite(parsed) && parsed >= 100) {
				this.tokenBudget = parsed;
				this.recompute();
			}
		});

		// Output format selector
		const formatWrap = controls.createDiv({ cls: 'amg-field' });
		formatWrap.createEl('label', { text: 'Export format' });
		const formatSelect = formatWrap.createEl('select');
		for (const [val, label] of [
			['markdown', 'Markdown'],
			['json', 'JSON (MCP / LLM)'],
		] as const) {
			const opt = formatSelect.createEl('option', { value: val, text: label });
			if (val === this.format) opt.selected = true;
		}
		formatSelect.addEventListener('change', () => {
			this.format = formatSelect.value === 'json' ? 'json' : 'markdown';
			this.recompute();
		});

		// Memory type filter selector (always visible so active side-panel filters are never silent)
		const typeWrap = controls.createDiv({ cls: 'amg-field' });
		typeWrap.createEl('label', { text: 'Memory type filter' });
		const typeSelect = typeWrap.createEl('select');
		const filterChoices: MemoryTypeFilter[] = ['all', ...MEMORY_TYPES];
		for (const mt of filterChoices) {
			const opt = typeSelect.createEl('option', {
				value: mt,
				text: mt === 'all' ? 'All types' : mt,
			});
			if (mt === this.memoryFilter) opt.selected = true;
		}
		typeSelect.addEventListener('change', () => {
			const val = typeSelect.value;
			this.memoryFilter = filterChoices.includes(val as MemoryTypeFilter)
				? (val as MemoryTypeFilter)
				: 'all';
			this.recompute();
		});

		this.statsEl = contentEl.createDiv({ cls: 'amg-modal-stats' });
		this.previewEl = contentEl.createEl('textarea', {
			cls: 'amg-preview-textarea',
			attr: { rows: '14', readonly: 'true' },
		});

		const footer = contentEl.createDiv({ cls: 'amg-modal-footer' });
		const copyBtn = footer.createEl('button', {
			cls: 'amg-btn-primary',
			text: 'Copy subgraph pack',
			attr: { type: 'button' },
		});
		copyBtn.addEventListener('click', () => {
			void copyToClipboard(this.lastOutput).then((ok) => {
				this.plugin.lastExportedContext = this.lastOutput;
				new Notice(ok ? 'Subgraph pack copied to clipboard.' : 'Subgraph pack ready (clipboard unavailable).');
			});
		});

		const closeBtn = footer.createEl('button', {
			cls: 'amg-btn-secondary',
			text: 'Close',
			attr: { type: 'button' },
		});
		closeBtn.addEventListener('click', () => this.close());

		this.recompute();
	}

	private recompute(): void {
		const pack = packSubgraph(this.plugin.graph, this.seedId, {
			maxHops: this.maxHops,
			tokenBudget: this.tokenBudget,
			memoryTypeFilter: this.memoryFilter,
			format: this.format,
		});
		this.lastOutput = this.format === 'json' ? formatSubgraphJson(pack) : formatSubgraphMarkdown(pack);
		if (this.statsEl) {
			const filterLabel = this.memoryFilter === 'all' ? 'all types' : `type: ${this.memoryFilter}`;
			this.statsEl.setText(
				`Packed ${pack.nodes.length} of ${pack.candidateCount} candidate nodes · ${pack.tokensUsed} / ${pack.tokenBudget} tokens · ${pack.edges.length} edges · ${filterLabel}`,
			);
		}
		if (this.previewEl) {
			this.previewEl.value = this.lastOutput;
		}
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}

export class ClusterBridgeModal extends Modal {
	private plugin: AgentMemoryGraphPlugin;

	constructor(app: App, plugin: AgentMemoryGraphPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		this.plugin.trackModal(this);
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('amg-modal');

		const report = analyzeClustersAndBridges(this.plugin.graph);
		contentEl.createEl('h2', { text: 'Memory clusters and bridge notes' });
		contentEl.createDiv({
			cls: 'amg-modal-stats',
			text: `${report.clusters.length} connected cluster(s) · ${report.bridges.length} bridge note(s) · ${report.isolatedCount} isolated note(s)`,
		});

		const list = contentEl.createDiv({ cls: 'amg-report-list' });

		list.createEl('h3', { text: 'Connected clusters' });
		if (report.clusters.length === 0) {
			list.createDiv({ cls: 'amg-empty-inline', text: 'No multi-note clusters found.' });
		} else {
			for (const c of report.clusters) {
				const hub = this.plugin.graph.nodes[c.hubId];
				const row = list.createDiv({ cls: 'amg-report-row' });
				row.createDiv({
					cls: 'amg-report-title',
					text: `Cluster #${c.id} (${c.size} notes · dominant: ${c.dominantMemoryType})`,
				});
				row.createDiv({
					cls: 'amg-report-sub',
					text: `Hub: ${hub?.title ?? c.hubId}`,
				});
			}
		}

		list.createEl('h3', { text: 'Bridge notes' });
		if (report.bridges.length === 0) {
			list.createDiv({ cls: 'amg-empty-inline', text: 'No bridge notes detected.' });
		} else {
			for (const b of report.bridges.slice(0, 25)) {
				const btn = list.createEl('button', {
					cls: 'amg-node-row',
					attr: { type: 'button' },
				});
				const main = btn.createDiv({ cls: 'amg-node-main' });
				main.createSpan({ cls: 'amg-node-title', text: b.node.title });
				main.createSpan({
					cls: `amg-type-badge amg-type-${b.node.memoryType}`,
					text: b.node.memoryType,
				});
				btn.createDiv({ cls: 'amg-node-detail', text: b.reason });
				btn.addEventListener('click', () => {
					const file = this.app.vault.getAbstractFileByPath(b.node.path);
					if (file instanceof TFile) {
						void this.app.workspace.getLeaf(false).openFile(file);
						this.close();
					}
				});
			}
		}

		const footer = contentEl.createDiv({ cls: 'amg-modal-footer' });
		const copyBtn = footer.createEl('button', {
			cls: 'amg-btn-primary',
			text: 'Copy report',
			attr: { type: 'button' },
		});
		copyBtn.addEventListener('click', () => {
			const lines = [
				'# Memory Clusters and Bridge Notes',
				'',
				...report.clusters.map(
					(c) =>
						`- Cluster #${c.id}: ${c.size} notes (dominant: ${c.dominantMemoryType}, hub: ${this.plugin.graph.nodes[c.hubId]?.title ?? c.hubId})`,
				),
				'',
				'## Bridge Notes',
				...report.bridges.map((b) => `- **${b.node.title}** (\`${b.node.memoryType}\`): ${b.reason}`),
			];
			const md = lines.join('\n');
			this.plugin.lastExportedContext = md;
			void copyToClipboard(md).then((ok) => {
				new Notice(ok ? 'Cluster and bridge report copied.' : 'Cluster report ready (clipboard unavailable).');
			});
		});

		const closeBtn = footer.createEl('button', {
			cls: 'amg-btn-secondary',
			text: 'Close',
			attr: { type: 'button' },
		});
		closeBtn.addEventListener('click', () => this.close());
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}

export class MissingLinksModal extends Modal {
	private plugin: AgentMemoryGraphPlugin;

	constructor(app: App, plugin: AgentMemoryGraphPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		this.plugin.trackModal(this);
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass('amg-modal');

		const suggestions = suggestMissingLinks(this.plugin.graph, {
			limit: 30,
			rawBodies: this.plugin.rawBodies,
		});
		contentEl.createEl('h2', { text: 'Missing-link suggestion report' });
		contentEl.createDiv({
			cls: 'amg-modal-stats',
			text: `${suggestions.length} high-signal unlinked pair(s) found`,
		});

		const list = contentEl.createDiv({ cls: 'amg-report-list' });
		if (suggestions.length === 0) {
			list.createDiv({ cls: 'amg-empty-inline', text: 'No missing-link suggestions detected.' });
		} else {
			for (const s of suggestions) {
				const row = list.createDiv({ cls: 'amg-report-row' });
				row.createDiv({
					cls: 'amg-report-title',
					text: `${s.sourceTitle} <-> ${s.targetTitle} (score ${s.score.toFixed(2)})`,
				});
				row.createDiv({ cls: 'amg-report-sub', text: s.reasons.join(' · ') });
				const rowActions = row.createDiv({ cls: 'amg-row-actions' });
				const openSrc = rowActions.createEl('button', {
					cls: 'amg-btn-small',
					text: `Open ${s.sourceTitle}`,
					attr: { type: 'button' },
				});
				openSrc.addEventListener('click', () => {
					const f = this.app.vault.getAbstractFileByPath(s.sourceId);
					if (f instanceof TFile) {
						void this.app.workspace.getLeaf(false).openFile(f);
						this.close();
					}
				});
				const openDst = rowActions.createEl('button', {
					cls: 'amg-btn-small',
					text: `Open ${s.targetTitle}`,
					attr: { type: 'button' },
				});
				openDst.addEventListener('click', () => {
					const f = this.app.vault.getAbstractFileByPath(s.targetId);
					if (f instanceof TFile) {
						void this.app.workspace.getLeaf(false).openFile(f);
						this.close();
					}
				});
			}
		}

		const footer = contentEl.createDiv({ cls: 'amg-modal-footer' });
		const copyBtn = footer.createEl('button', {
			cls: 'amg-btn-primary',
			text: 'Copy report',
			attr: { type: 'button' },
		});
		copyBtn.addEventListener('click', () => {
			const md = [
				'# Missing-Link Suggestion Report',
				'',
				...suggestions.map(
					(s) => `- [[${s.sourceTitle}]] <-> [[${s.targetTitle}]] (score ${s.score.toFixed(2)}): ${s.reasons.join('; ')}`,
				),
			].join('\n');
			this.plugin.lastExportedContext = md;
			void copyToClipboard(md).then((ok) => {
				new Notice(
					ok ? 'Missing-link suggestion report copied.' : 'Missing-link report ready (clipboard unavailable).',
				);
			});
		});

		const closeBtn = footer.createEl('button', {
			cls: 'amg-btn-secondary',
			text: 'Close',
			attr: { type: 'button' },
		});
		closeBtn.addEventListener('click', () => this.close());
	}

	onClose(): void {
		this.plugin.untrackModal(this);
		this.contentEl.empty();
	}
}
