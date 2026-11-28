import { PluginSettingTab, type App, type SettingDefinitionItem } from 'obsidian';
import { sponsorsSettingItemsWithWhatPro } from './license/github-obsidian';
import { helloSettingItems } from './hello/settings';
import { PRO_UI, isPro } from './pro';
import type AgentMemoryGraphPlugin from './main';

export type PackOutputFormat = 'markdown' | 'json';

export interface AgentMemoryGraphSettings {
	/** Comma-separated vault folder prefixes excluded from graph indexing. */
	excludedFolders: string;
	/** Maximum number of hub notes displayed in the side panel. */
	hubLimit: number;
	/** Default hop depth for the Pro token-budgeted subgraph packer (2 or 3). */
	defaultPackHops: number;
	/** Default token budget for the Pro subgraph packer. */
	defaultTokenBudget: number;
	/** Default export format for the Pro subgraph packer. */
	defaultPackFormat: PackOutputFormat;
	/** Vault folder where Pro .canvas subgraph exports are written. */
	canvasExportFolder: string;
}

export const DEFAULT_SETTINGS: AgentMemoryGraphSettings = {
	excludedFolders: 'Templates, Archive',
	hubLimit: 12,
	defaultPackHops: 2,
	defaultTokenBudget: 2000,
	defaultPackFormat: 'markdown',
	canvasExportFolder: 'Memory Canvases',
};

export function parseExcludedFolders(raw: string): string[] {
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

export function normalizeSettings(raw: Partial<AgentMemoryGraphSettings> | null | undefined): AgentMemoryGraphSettings {
	const src = raw ?? {};
	const hubLimit =
		typeof src.hubLimit === 'number' && Number.isFinite(src.hubLimit)
			? Math.max(3, Math.min(50, Math.round(src.hubLimit)))
			: DEFAULT_SETTINGS.hubLimit;
	const defaultPackHops =
		typeof src.defaultPackHops === 'number' && Number.isFinite(src.defaultPackHops)
			? Math.max(2, Math.min(3, Math.round(src.defaultPackHops)))
			: DEFAULT_SETTINGS.defaultPackHops;
	const defaultTokenBudget =
		typeof src.defaultTokenBudget === 'number' && Number.isFinite(src.defaultTokenBudget)
			? Math.max(200, Math.min(32000, Math.round(src.defaultTokenBudget)))
			: DEFAULT_SETTINGS.defaultTokenBudget;
	const defaultPackFormat: PackOutputFormat = src.defaultPackFormat === 'json' ? 'json' : 'markdown';

	return {
		excludedFolders: typeof src.excludedFolders === 'string' ? src.excludedFolders : DEFAULT_SETTINGS.excludedFolders,
		hubLimit,
		defaultPackHops,
		defaultTokenBudget,
		defaultPackFormat,
		canvasExportFolder:
			typeof src.canvasExportFolder === 'string' ? src.canvasExportFolder : DEFAULT_SETTINGS.canvasExportFolder,
	};
}

export class AgentMemoryGraphSettingTab extends PluginSettingTab {
	plugin: AgentMemoryGraphPlugin;

	constructor(app: App, plugin: AgentMemoryGraphPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const proActive = isPro();
		return [
			...(this.plugin.hello ? helloSettingItems(this.plugin.hello) : []),
			{
				name: 'Excluded folders',
				desc: 'Comma-separated vault folders skipped when indexing the memory graph.',
				control: {
					type: 'text',
					key: 'excludedFolders',
					defaultValue: DEFAULT_SETTINGS.excludedFolders,
					placeholder: 'Templates, Archive',
				},
			},
			{
				name: 'Hub list limit',
				desc: 'Maximum number of dense hub entities shown in the side panel.',
				control: {
					type: 'slider',
					key: 'hubLimit',
					defaultValue: DEFAULT_SETTINGS.hubLimit,
					min: 5,
					max: 30,
					step: 1,
				},
			},
			{
				name: 'Default subgraph pack hops',
				desc: proActive
					? 'Hop radius (2 or 3) used when packing token-budgeted subgraphs.'
					: 'Hop radius (2 or 3) used when packing token-budgeted subgraphs (Pro feature).',
				control: {
					type: 'dropdown',
					key: 'defaultPackHops',
					defaultValue: String(DEFAULT_SETTINGS.defaultPackHops),
					options: {
						'2': '2 hops',
						'3': '3 hops',
					},
				},
			},
			{
				name: 'Default token budget',
				desc: proActive
					? 'Maximum token budget for exported Markdown or JSON subgraph context packs.'
					: 'Maximum token budget for exported Markdown or JSON subgraph context packs (Pro feature).',
				control: {
					type: 'slider',
					key: 'defaultTokenBudget',
					defaultValue: DEFAULT_SETTINGS.defaultTokenBudget,
					min: 400,
					max: 8000,
					step: 200,
				},
			},
			{
				name: 'Default subgraph pack format',
				desc: proActive
					? 'Output format used by default in the subgraph packer modal.'
					: 'Output format used by default in the subgraph packer modal (Pro feature).',
				control: {
					type: 'dropdown',
					key: 'defaultPackFormat',
					defaultValue: DEFAULT_SETTINGS.defaultPackFormat,
					options: {
						markdown: 'Markdown context pack',
						json: 'JSON graph pack (MCP / LLM)',
					},
				},
			},
			{
				name: 'Canvas export folder',
				desc: proActive
					? 'Vault folder where exported Obsidian Canvas subgraph files are saved.'
					: 'Vault folder where exported Obsidian Canvas subgraph files are saved (Pro feature).',
				control: {
					type: 'text',
					key: 'canvasExportFolder',
					defaultValue: DEFAULT_SETTINGS.canvasExportFolder,
					placeholder: 'Memory Canvases',
				},
			},
			...(this.plugin.pro
				? sponsorsSettingItemsWithWhatPro(this.plugin.pro, PRO_UI, () => this.plugin.openWhatPro())
				: []),
		];
	}

	getControlValue(key: string): unknown {
		if (key === 'defaultPackHops') return String(this.plugin.settings.defaultPackHops);
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		let needsReindex = false;
		if (key === 'excludedFolders' && typeof value === 'string') {
			this.plugin.settings.excludedFolders = value;
			needsReindex = true;
		} else if (key === 'hubLimit' && typeof value === 'number') {
			this.plugin.settings.hubLimit = value;
		} else if (key === 'defaultPackHops') {
			const parsed = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
			if (parsed === 2 || parsed === 3) this.plugin.settings.defaultPackHops = parsed;
		} else if (key === 'defaultTokenBudget' && typeof value === 'number') {
			this.plugin.settings.defaultTokenBudget = value;
		} else if (key === 'defaultPackFormat' && (value === 'markdown' || value === 'json')) {
			this.plugin.settings.defaultPackFormat = value;
		} else if (key === 'canvasExportFolder' && typeof value === 'string') {
			this.plugin.settings.canvasExportFolder = value;
		}
		this.plugin.settings = normalizeSettings(this.plugin.settings);
		await this.plugin.saveSettings();
		if (needsReindex) {
			this.plugin.scheduleRefresh();
		} else {
			this.plugin.refreshViews();
		}
	}
}
