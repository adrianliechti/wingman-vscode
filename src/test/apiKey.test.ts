import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';

import { toCustomEndpointModels } from '../models';

const baseUrl = 'http://localhost:4242/v1';
const models = toCustomEndpointModels(['gpt-6-sol'], baseUrl).models;
const defaultFile = '/User/chatLanguageModels.json';
const profileFile = '/User/profiles/work/chatLanguageModels.json';

type Group = { name: string, vendor: string, apiKey?: string, models?: unknown[], [key: string]: unknown };
type Uri = { fsPath: string };

function harness(initialGroups: Group[] = [wingmanGroup()], { providerPresent = true, aiDisabled = false } = {}) {
	const files = new Map<string, string>([[defaultFile, JSON.stringify(initialGroups)]]);
	const extensionSecrets = new Map<string, string>();
	const nativeSecrets = new Map<string, string>();
	const state = new Map<string, unknown>();
	const commands = new Map<string, () => Promise<void> | undefined>();
	const commandContext = new Map<string, unknown>();
	const messages: string[] = [];
	const logs: unknown[][] = [];
	const discoveryHeaders: string[] = [];
	let apiKey = 'first-test-key';
	let secretCreations = 0;
	let failSecretCreation = false;
	let failGroupWrite = false;
	let failedFile = defaultFile;
	let currentFile = defaultFile;
	let vendorAvailable = true;
	let providerActivations = 0;
	let utilityModelInstances = 0;
	let hostConfigurations = 0;
	let onExtensionsChanged: (() => void) | undefined;
	let onModelsChanged: (() => void) | undefined;
	let onConfigurationChanged: ((event: { affectsConfiguration: (key: string) => boolean }) => void) | undefined;
	let onDiscovery: ((signal: AbortSignal) => Promise<void>) | undefined;
	let onSecretCreation: (() => void) | undefined;

	class FileSystemError extends Error { code = 'FileNotFound'; }
	const disposable = { dispose() { } };
	const logger = {
		...disposable,
		info: (...args: unknown[]) => logs.push(args),
		warn: (...args: unknown[]) => logs.push(args),
		error: (...args: unknown[]) => logs.push(args),
	};
	const mockVscode = {
		extensions: {
			getExtension: () => providerPresent ? { activate: async () => { providerActivations++; } } : undefined,
			onDidChange: (callback: () => void) => { onExtensionsChanged = callback; return disposable; },
		},
		FileSystemError,
		FileType: { Directory: 2 },
		Uri: { joinPath: (uri: Uri, ...parts: string[]) => ({ fsPath: path.posix.join(uri.fsPath, ...parts) }) },
		window: {
			createOutputChannel: () => logger,
			registerWebviewViewProvider: () => disposable,
			showInformationMessage: async (message: string) => { messages.push(message); },
			showWarningMessage: async (message: string) => { messages.push(message); },
			showErrorMessage: async (message: string) => { messages.push(message); },
		},
		lm: {
			onDidChangeChatModels: (callback: () => void) => {
				onModelsChanged = callback;
				return { dispose() { onModelsChanged = undefined; } };
			},
			selectChatModels: async () => [],
		},
		workspace: {
			getConfiguration: (section: string) => ({
				get: (name: string) => section === 'chat' ? aiDisabled : name === 'apiKey' ? apiKey : baseUrl,
			}),
			onDidChangeConfiguration: (callback: typeof onConfigurationChanged) => { onConfigurationChanged = callback; return disposable; },
			fs: {
				readDirectory: async () => files.has(profileFile) ? [['work', 2]] : [],
				readFile: async (uri: Uri) => {
					const content = files.get(uri.fsPath);
					if (content === undefined) {
						throw new FileSystemError();
					}
					return new TextEncoder().encode(content);
				},
				writeFile: async (uri: Uri, content: Uint8Array) => {
					const text = new TextDecoder().decode(content);
					if (failGroupWrite && uri.fsPath === failedFile && JSON.parse(text).some((group: Group) => group.name === 'Wingman' && group.apiKey !== '${input:chat.lm.secret.old}')) {
						throw new Error('Simulated write failure');
					}
					files.set(uri.fsPath, text);
				},
			},
		},
		commands: {
			registerCommand: (name: string, callback: () => Promise<void> | undefined) => {
				commands.set(name, callback);
				return disposable;
			},
			executeCommand: async (command: string, arg: string | Group, value?: boolean) => {
				if (command === 'setContext') {
					assert.strictEqual(typeof arg, 'string');
					commandContext.set(arg as string, value);
					return;
				}
				assert.strictEqual(typeof arg, 'object');
				const group = arg as Group;
				assert.ok(providerActivations > 0, 'activate Copilot before configuring its provider');
				if (!vendorAvailable) {
					throw new Error('Vendor customendpoint not found.');
				}
				assert.ok(['lm.addLanguageModelsProviderGroup', 'lm.migrateLanguageModelsProviderGroup'].includes(command));
				const groups: Group[] = JSON.parse(files.get(currentFile) ?? '[]');
				const storedGroup = { ...group };
				// Like VS Code, create secrets before checking for duplicate groups,
				// but only when the caller actually supplies a key.
				if (typeof group.apiKey === 'string') {
					if (failSecretCreation) {
						throw new Error('Simulated secret creation failure');
					}
					const reference = '${input:chat.lm.secret.' + nativeSecrets.size + '}';
					nativeSecrets.set(reference, group.apiKey);
					storedGroup.apiKey = reference;
					secretCreations++;
				}
				if (groups.some(existing => existing.name === group.name && existing.vendor === group.vendor)) {
					throw new Error('Language model group already exists');
				}
				groups.push(storedGroup);
				files.set(currentFile, JSON.stringify(groups));
				onSecretCreation?.();
			},
		},
	};
	const context = {
		subscriptions: [],
		globalStorageUri: { fsPath: '/User/globalStorage/wingman' },
		globalState: {
			get: (key: string) => state.get(key),
			update: async (key: string, value: unknown) => { state.set(key, value); },
		},
		secrets: {
			get: async (key: string) => extensionSecrets.get(key),
			store: async (key: string, value: string) => { extensionSecrets.set(key, value); },
		},
	};
	const filename = path.join(__dirname, '../extension.js');
	const localRequire = createRequire(filename);
	const extensionModule: { exports: { activate?: (context: unknown) => void } } = { exports: {} };
	runInNewContext(readFileSync(filename, 'utf8'), {
		module: extensionModule, exports: extensionModule.exports,
		require: (name: string) => name === 'vscode' ? mockVscode : name === './utilityModels'
			? { UtilityModelDefaults: class { constructor() { utilityModelInstances++; } sync() { } dispose() { utilityModelInstances--; } } }
			: name === './agentHost'
				? { WingmanAgentHost: class { configure() { hostConfigurations++; } dispose() { } } }
				: name === './chatView'
					? { chatViewId: 'wingman.chat', WingmanChatView: class { dispose() { } } }
					: localRequire(name),
		TextEncoder, TextDecoder, AbortController, AbortSignal,
		fetch: async (_url: string, options: { headers: { Authorization: string }, signal: AbortSignal }) => {
			discoveryHeaders.push(options.headers.Authorization);
			await onDiscovery?.(options.signal);
			return { ok: true, json: async () => ({ data: [{ id: 'gpt-6-sol' }] }) };
		},
	}, { filename });
	extensionModule.exports.activate!(context);

	return {
		files, state, messages, logs, discoveryHeaders, nativeSecrets,
		set providerPresent(value: boolean) { providerPresent = value; },
		set aiDisabled(value: boolean) {
			aiDisabled = value;
			onConfigurationChanged?.({ affectsConfiguration: key => key === 'chat.disableAIFeatures' });
		},
		set vendorAvailable(value: boolean) { vendorAvailable = value; },
		extensionsChanged: () => onExtensionsChanged?.(),
		modelsChanged: () => onModelsChanged?.(),
		get providerActivations() { return providerActivations; },
		get utilityModelInstances() { return utilityModelInstances; },
		get hostConfigurations() { return hostConfigurations; },
		get syncAvailable() { return commandContext.get('wingman.modelSyncAvailable'); },
		get secretCreations() { return secretCreations; },
		set apiKey(value: string) { apiKey = value; },
		set failSecretCreation(value: boolean) { failSecretCreation = value; },
		set failGroupWrite(value: boolean) { failGroupWrite = value; },
		set failedFile(value: string) { failedFile = value; },
		set currentFile(value: string) { currentFile = value; },
		set onSecretCreation(value: () => void) { onSecretCreation = value; },
		set onDiscovery(value: (signal: AbortSignal) => Promise<void>) { onDiscovery = value; },
		sync: () => commands.get('wingman.syncModels')!(),
		group: (file = defaultFile): Group => JSON.parse(files.get(file)!).find((group: Group) => group.name === 'Wingman'),
	};
}

function wingmanGroup(): Group {
	return {
		name: 'Wingman', vendor: 'customendpoint', apiType: 'chat-completions',
		apiKey: '${input:chat.lm.secret.old}', models,
		settings: { 'gpt-6-sol': { reasoningEffort: 'high' } },
	};
}

suite('API key sync', () => {
	test('skips model sync while Copilot is unavailable and starts when enabled', async () => {
		const app = harness(undefined, { providerPresent: false });
		await app.sync();
		assert.strictEqual(app.syncAvailable, false);
		assert.strictEqual(app.utilityModelInstances, 0);
		assert.strictEqual(app.discoveryHeaders.length, 0);
		assert.deepStrictEqual(app.messages, []);
		app.providerPresent = true;
		app.extensionsChanged();
		await new Promise(resolve => setImmediate(resolve));
		assert.strictEqual(app.syncAvailable, true);
		assert.strictEqual(app.secretCreations, 1, 'enabling Copilot starts sync');
	});

	test('honors the AI setting while keeping the Wingman agent host available', async () => {
		const app = harness(undefined, { aiDisabled: true });
		await app.sync();
		assert.strictEqual(app.syncAvailable, false);
		assert.strictEqual(app.providerActivations, 0);
		assert.strictEqual(app.utilityModelInstances, 0);
		assert.strictEqual(app.hostConfigurations, 1);

		app.aiDisabled = false;
		await new Promise(resolve => setImmediate(resolve));
		assert.strictEqual(app.syncAvailable, true);
		assert.strictEqual(app.providerActivations, 1);
		assert.strictEqual(app.utilityModelInstances, 1);
		assert.strictEqual(app.discoveryHeaders.length, 1);

		app.aiDisabled = true;
		await app.sync();
		assert.strictEqual(app.syncAvailable, false);
		assert.strictEqual(app.utilityModelInstances, 0);
		assert.strictEqual(app.discoveryHeaders.length, 1);
	});

	test('cancels model discovery when AI is disabled during sync', async () => {
		const app = harness();
		const signal = await new Promise<AbortSignal>(resolve => {
			app.onDiscovery = signal => {
				resolve(signal);
				return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
			};
		});
		app.aiDisabled = true;
		assert.strictEqual(signal.aborted, true);
		await new Promise(resolve => setImmediate(resolve));
		assert.strictEqual(app.secretCreations, 0);
		assert.deepStrictEqual(app.messages, []);
	});

	test('explains unavailable vendors and retries when models become available', async () => {
		const app = harness();
		app.vendorAvailable = false;
		await app.sync();
		assert.strictEqual(app.secretCreations, 0);
		assert.ok(app.messages.some(message => message.includes('Enable GitHub Copilot Chat') && message.includes('policy')));
		app.vendorAvailable = true;
		app.modelsChanged();
		await new Promise(resolve => setImmediate(resolve));
		assert.strictEqual(app.secretCreations, 1);
	});
	test('rotates the chat credential when only the API key changes', async () => {
		const app = harness();
		await app.sync();
		const originalReference = app.group().apiKey;
		app.apiKey = 'second-test-key';
		await app.sync();

		assert.notStrictEqual(app.group().apiKey, originalReference);
		assert.strictEqual(app.nativeSecrets.get(app.group().apiKey!), 'second-test-key');
		assert.strictEqual(app.discoveryHeaders.at(-1), 'Bearer second-test-key');
		assert.deepStrictEqual(app.group().models, models);
		assert.deepStrictEqual(app.group().settings, wingmanGroup().settings);
		assert.ok(!app.files.get(defaultFile)!.includes('test-key'));
		assert.ok(!JSON.stringify([...app.state, ...app.logs]).includes('test-key'));
	});

	test('reuses the saved credential and removes the temporary group', async () => {
		const app = harness();
		await app.sync();
		const content = app.files.get(defaultFile);
		const creations = app.secretCreations;
		await app.sync();
		assert.strictEqual(app.secretCreations, creations);
		assert.strictEqual(app.files.get(defaultFile), content);
		assert.strictEqual(JSON.parse(content!).length, 1);
	});

	test('updates all existing profiles and preserves unrelated groups', async () => {
		const unrelated = { name: 'Other', vendor: 'customendpoint', apiKey: '${input:other}' };
		const app = harness([unrelated, wingmanGroup()]);
		app.files.set(profileFile, JSON.stringify([wingmanGroup()]));
		await app.sync();
		assert.strictEqual(app.group(profileFile).apiKey, app.group().apiKey);
		assert.deepStrictEqual(JSON.parse(app.files.get(defaultFile)!)[0], unrelated);
	});

	test('normalizes an empty API key for discovery and chat', async () => {
		const app = harness();
		app.apiKey = '   ';
		await app.sync();
		assert.strictEqual(app.nativeSecrets.get(app.group().apiKey!), '-');
		assert.strictEqual(app.discoveryHeaders.at(-1), 'Bearer -');
	});

	test('reports secret failures without replacing the working group and retries', async () => {
		const app = harness();
		app.failSecretCreation = true;
		await app.sync();
		assert.deepStrictEqual(app.group(), wingmanGroup());
		assert.ok(app.messages.at(-1)?.includes('model sync failed'));
		app.failSecretCreation = false;
		await app.sync();
		assert.strictEqual(app.nativeSecrets.get(app.group().apiKey!), 'first-test-key');
	});

	test('reports a failed credential write instead of claiming the group is up to date', async () => {
		const app = harness();
		app.failGroupWrite = true;
		await app.sync();
		assert.deepStrictEqual(app.group(), wingmanGroup());
		assert.ok(app.messages.at(-1)?.includes('model sync failed'));
		const creations = app.secretCreations;
		app.failGroupWrite = false;
		await app.sync();
		assert.strictEqual(app.nativeSecrets.get(app.group().apiKey!), 'first-test-key');
		assert.strictEqual(app.secretCreations, creations);
	});

	test('reuses the first-install credential on subsequent syncs', async () => {
		const app = harness([]);
		await app.sync();
		const reference = app.group().apiKey;
		await app.sync();
		assert.strictEqual(app.group().apiKey, reference);
		assert.strictEqual(app.secretCreations, 1);
		assert.strictEqual(app.nativeSecrets.get(reference!), 'first-test-key');
	});

	test('repairs a partially updated set of profiles without creating another credential', async () => {
		const app = harness();
		app.files.set(profileFile, JSON.stringify([wingmanGroup()]));
		app.failedFile = profileFile;
		app.failGroupWrite = true;
		await app.sync();
		assert.notStrictEqual(app.group().apiKey, app.group(profileFile).apiKey);
		assert.ok(app.messages.at(-1)?.includes('model sync failed'));
		const creations = app.secretCreations;
		app.failGroupWrite = false;
		await app.sync();
		assert.strictEqual(app.secretCreations, creations);
		assert.strictEqual(app.group().apiKey, app.group(profileFile).apiKey);
	});

	test('seeds the current profile when only another profile contains Wingman', async () => {
		const app = harness([]);
		app.files.set(profileFile, JSON.stringify([wingmanGroup()]));
		await app.sync();
		assert.strictEqual(app.group().apiKey, app.group(profileFile).apiKey);
		assert.strictEqual(app.nativeSecrets.get(app.group().apiKey!), 'first-test-key');
		assert.strictEqual(app.secretCreations, 1);
		assert.strictEqual(JSON.parse(app.files.get(defaultFile)!).length, 1);
	});

	test('finds credentials created in a custom profile', async () => {
		const app = harness();
		app.currentFile = profileFile;
		app.files.set(profileFile, JSON.stringify([wingmanGroup()]));
		await app.sync();
		assert.strictEqual(app.group().apiKey, app.group(profileFile).apiKey);
		assert.strictEqual(app.nativeSecrets.get(app.group(profileFile).apiKey!), 'first-test-key');
		assert.strictEqual(JSON.parse(app.files.get(profileFile)!).length, 1);
	});

	test('preserves group changes made while the credential is being created', async () => {
		const app = harness();
		app.onSecretCreation = () => {
			const groups: Group[] = JSON.parse(app.files.get(defaultFile)!);
			groups[0].settings = { 'gpt-6-sol': { reasoningEffort: 'max' } };
			groups.push({ name: 'New group', vendor: 'customendpoint' });
			app.files.set(defaultFile, JSON.stringify(groups));
		};
		await app.sync();
		assert.deepStrictEqual(app.group().settings, { 'gpt-6-sol': { reasoningEffort: 'max' } });
		assert.strictEqual(JSON.parse(app.files.get(defaultFile)!).length, 2);
	});
});
