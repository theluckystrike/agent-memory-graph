import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId, reloadPlugin } from './load';
import type AgentMemoryGraphPlugin from '../../src/main';

async function setPro(on: boolean): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, value) => {
			const p = (
				app as unknown as { plugins: { plugins: Record<string, AgentMemoryGraphPlugin> } }
			).plugins.plugins[id]!;
			if (!value) {
				p.pro!.signOut();
				return;
			}
			const opts = (p.pro as unknown as { opts: { http: unknown } }).opts;
			opts.http = () =>
				Promise.resolve({
					status: 200,
					json: {
						data: {
							viewer: { login: 'demo-reader' },
							user: {
								sponsorshipForViewerAsSponsor: {
									isActive: true,
									isOneTimePayment: false,
									tier: { name: '$5 a month', monthlyPriceInCents: 500 },
								},
							},
						},
					},
				});
			app.secretStorage.setSecret(`${id}-github-token`, 'gho_' + '0'.repeat(36));
			await p.pro!.refreshNow();
		},
		pluginId,
		on,
	);
}

async function seedMemoryVault(): Promise<void> {
	await obsidianPage.write(
		'Agent Architecture.md',
		[
			'---',
			'memory_type: decision',
			'entity: [Agent Runtime, Memory Graph]',
			'tags: [architecture]',
			'confidence: 0.95',
			'---',
			'# Agent Architecture',
			'Links to [[Auth Policy]] and [[Deploy Procedure]].',
		].join('\n'),
	);
	await obsidianPage.write(
		'Auth Policy.md',
		[
			'---',
			'memory_type: fact',
			'entity: [Auth Service, Agent Runtime]',
			'tags: [security]',
			'confidence: 0.9',
			'---',
			'# Auth Policy',
			'Offline local checks. See [[Incident 2026-11]].',
		].join('\n'),
	);
	await obsidianPage.write(
		'Deploy Procedure.md',
		[
			'---',
			'memory_type: procedure',
			'entity: [Release Pipeline]',
			'tags: [ops]',
			'confidence: 0.88',
			'---',
			'# Deploy Procedure',
			'Verify tests before release.',
		].join('\n'),
	);
	await obsidianPage.write(
		'Incident 2026-11.md',
		[
			'---',
			'memory_type: episodic',
			'entity: [Auth Service]',
			'tags: [security]',
			'confidence: 0.8',
			'---',
			'# Incident 2026-11',
			'Token budget tightened.',
		].join('\n'),
	);
	await obsidianPage.write(
		'Cache Fact.md',
		[
			'---',
			'memory_type: fact',
			'entity: [Agent Runtime]',
			'tags: [architecture]',
			'confidence: 0.82',
			'---',
			'# Cache Fact',
			'Agent Architecture caches metadata in memory.',
		].join('\n'),
	);
	await obsidianPage.write(
		'Orphan Memory.md',
		[
			'---',
			'memory_type: episodic',
			'tags: [misc]',
			'---',
			'# Orphan Memory',
			'No links yet.',
		].join('\n'),
	);
}

async function closeAnyModal(): Promise<void> {
	await browser.keys('Escape');
	await browser.pause(200);
}

describe(`${pluginId} smoke and E2E`, function () {
	before(async function () {
		await setPro(false);
		await seedMemoryVault();
		await obsidianPage.openFile('Agent Architecture.md');
		await browser.executeObsidian(async ({ app }, id) => {
			const p = (
				app as unknown as { plugins: { plugins: Record<string, AgentMemoryGraphPlugin> } }
			).plugins.plugins[id]!;
			await p.refreshGraph();
		}, pluginId);
	});

	after(async function () {
		await closeAnyModal();
		await setPro(false);
	});

	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('renders the plugin settings tab via app.setting.openTabById with free and Pro controls', async function () {
		const text = await browser.executeObsidian(async ({ app }, id) => {
			const setting = (
				app as unknown as {
					setting: { open(): void; openTabById(tabId: string): void; close(): void };
				}
			).setting;
			setting.open();
			setting.openTabById(id);
			try {
				for (let i = 0; i < 40; i++) {
					const el = activeDocument.querySelector('.modal.mod-settings .vertical-tab-content, .vertical-tab-content');
					const t = el?.textContent ?? '';
					if (t.includes('Excluded folders') && t.includes('Pro')) return t;
					await new Promise((r) => setTimeout(r, 100));
				}
				const el = activeDocument.querySelector('.modal.mod-settings .vertical-tab-content, .vertical-tab-content');
				return el?.textContent ?? '';
			} finally {
				setting.close();
			}
		}, pluginId);
		expect(text).toContain('Excluded folders');
		expect(text).toContain('Hub list limit');
		expect(text).toContain('Default subgraph pack hops');
		expect(text).toContain('Default token budget');
		expect(text).toContain('Canvas export folder');
		expect(text).toContain('Pro');
	});

	it('opens the side panel, shows 1-hop neighbors, filters by memory_type, spots hubs and orphans, and copies 1-hop context in free mode', async function () {
		await setPro(false);
		await obsidianPage.openFile('Agent Architecture.md');
		await browser.executeObsidianCommand(`${pluginId}:open-memory-graph-panel`);
		await browser.$('.amg-view').waitForExist({ timeout: 5000 });

		const panelText = await browser.execute(() => document.querySelector('.amg-view')?.textContent ?? '');
		expect(panelText).toContain('Agent Architecture');
		expect(panelText).toContain('Auth Policy');
		expect(panelText).toContain('Deploy Procedure');
		expect(panelText).toContain('Upgrade to Pro');

		const upgradeHref = await browser.execute(
			() => document.querySelector('.amg-view .amg-pro-upgrade-link')?.getAttribute('href') ?? '',
		);
		expect(upgradeHref).toBe('https://notemods.com/pro/go?p=agent-memory-graph&s=side-panel');

		// Filter to fact only
		await browser.$('.amg-filter-pill[data-filter="fact"]').click();
		await browser.pause(200);
		const filteredText = await browser.execute(() => document.querySelector('.amg-list-body')?.textContent ?? '');
		expect(filteredText).toContain('Auth Policy');
		expect(filteredText).not.toContain('Deploy Procedure');

		// Reset filter to all and inspect Hubs & Orphans tabs
		await browser.$('.amg-filter-pill[data-filter="all"]').click();
		await browser.$('.amg-tab[data-tab="hubs"]').click();
		await browser.pause(200);
		const hubsText = await browser.execute(() => document.querySelector('.amg-list-body')?.textContent ?? '');
		expect(hubsText).toContain('Agent Architecture');

		await browser.$('.amg-tab[data-tab="orphans"]').click();
		await browser.pause(200);
		const orphansText = await browser.execute(() => document.querySelector('.amg-list-body')?.textContent ?? '');
		expect(orphansText).toContain('Orphan Memory');

		// Copy 1-hop context
		const copied = await browser.executeObsidian(async ({ app }, id) => {
			const p = (
				app as unknown as { plugins: { plugins: Record<string, AgentMemoryGraphPlugin> } }
			).plugins.plugins[id]!;
			return p.copyOneHopContext('Agent Architecture.md', 'all');
		}, pluginId);
		expect(copied).toContain('# Entity Memory Context: Agent Architecture');
		expect(copied).toContain('Auth Policy');
	});

	it('unlocks Pro subgraph packer, cluster/bridge analyzer, missing links, and .canvas export when Pro is active', async function () {
		await setPro(true);
		await obsidianPage.openFile('Agent Architecture.md');

		// 1. Subgraph packer modal
		await browser.executeObsidianCommand(`${pluginId}:pack-subgraph`);
		await browser.$('.modal .amg-modal').waitForExist({ timeout: 5000 });
		const previewVal = await browser.execute(
			() => (document.querySelector('.modal .amg-preview-textarea') as HTMLTextAreaElement | null)?.value ?? '',
		);
		expect(previewVal).toContain('Agent Memory Subgraph Pack: Agent Architecture');
		await closeAnyModal();

		// 2. Cluster & bridge modal
		await browser.executeObsidianCommand(`${pluginId}:analyze-clusters-bridges`);
		await browser.$('.modal .amg-modal').waitForExist({ timeout: 5000 });
		const clusterText = await browser.execute(() => document.querySelector('.modal .amg-modal')?.textContent ?? '');
		expect(clusterText).toContain('Cluster #1');
		expect(clusterText).toContain('Auth Policy');
		await closeAnyModal();

		// 3. Missing links modal
		await browser.executeObsidianCommand(`${pluginId}:missing-link-report`);
		await browser.$('.modal .amg-modal').waitForExist({ timeout: 5000 });
		const missingText = await browser.execute(() => document.querySelector('.modal .amg-modal')?.textContent ?? '');
		expect(missingText).toContain('Cache Fact');
		await closeAnyModal();

		// 4. Canvas export
		const canvasPath = await browser.executeObsidian(async ({ app }, id) => {
			const p = (
				app as unknown as { plugins: { plugins: Record<string, AgentMemoryGraphPlugin> } }
			).plugins.plugins[id]!;
			const f = await p.exportActiveSubgraphCanvas('Agent Architecture.md', 'all');
			return f?.path ?? '';
		}, pluginId);
		expect(canvasPath).toContain('.canvas');

		await setPro(false);
	});
});
