import { describe, expect, it } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import AgentMemoryGraphPlugin from '../src/main';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import manifest from '../manifest.json';

describe('AgentMemoryGraphPlugin', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new AgentMemoryGraphPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings({ hubLimit: 'bad' as never, defaultPackHops: 99 as never })).toEqual({
			...DEFAULT_SETTINGS,
			defaultPackHops: 3,
		});
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
	});
});
