import { describe, expect, it, vi } from 'vitest';
import {
    AutosaveStore,
    createAutosaveStore,
    LEGACY_AUTOSAVE_KEY,
    type AutosaveBackend,
    type LegacyAutosaveStorage,
} from './AutosaveStore';

class MemoryBackend implements AutosaveBackend {
    public readonly kind = 'electron-file' as const;
    public value: string | null = null;
    public failWrites = false;
    public async read(): Promise<string | null> { return this.value; }
    public async write(value: string): Promise<void> {
        if (this.failWrites) throw new Error('write failed');
        this.value = value;
    }
    public async clear(): Promise<void> { this.value = null; }
}

class MemoryLegacyStorage implements LegacyAutosaveStorage {
    private readonly values = new Map<string, string>();
    public getItem(key: string): string | null { return this.values.get(key) ?? null; }
    public setItem(key: string, value: string): void { this.values.set(key, value); }
    public removeItem(key: string): void { this.values.delete(key); }
}

describe('AutosaveStore', () => {
    it('writes, reads, and clears through the primary durable backend', async () => {
        const backend = new MemoryBackend();
        const store = new AutosaveStore(backend);

        await store.write('{"version":10}');
        expect(await store.read()).toBe('{"version":10}');
        await store.clear();
        expect(await store.read()).toBeNull();
    });

    it('migrates a legacy localStorage autosave only after a successful durable write', async () => {
        const backend = new MemoryBackend();
        const legacy = new MemoryLegacyStorage();
        legacy.setItem(LEGACY_AUTOSAVE_KEY, 'legacy-save');
        const store = new AutosaveStore(backend, legacy);

        expect(await store.read()).toBe('legacy-save');
        expect(backend.value).toBe('legacy-save');
        expect(legacy.getItem(LEGACY_AUTOSAVE_KEY)).toBeNull();
    });

    it('keeps legacy recovery data if migration to durable storage fails', async () => {
        const backend = new MemoryBackend();
        backend.failWrites = true;
        const legacy = new MemoryLegacyStorage();
        legacy.setItem(LEGACY_AUTOSAVE_KEY, 'recover-me');
        const store = new AutosaveStore(backend, legacy);

        await expect(store.read()).rejects.toThrow('write failed');
        expect(legacy.getItem(LEGACY_AUTOSAVE_KEY)).toBe('recover-me');
    });

    it('returns null when neither backend nor legacy storage has a save', async () => {
        expect(await new AutosaveStore(new MemoryBackend(), new MemoryLegacyStorage()).read()).toBeNull();
        expect(await new AutosaveStore(new MemoryBackend()).read()).toBeNull();
    });

    it('removes the legacy copy after durable writes and clears', async () => {
        const legacy = new MemoryLegacyStorage();
        const store = new AutosaveStore(new MemoryBackend(), legacy);
        legacy.setItem(LEGACY_AUTOSAVE_KEY, 'old');
        await store.write('new');
        expect(legacy.getItem(LEGACY_AUTOSAVE_KEY)).toBeNull();
        legacy.setItem(LEGACY_AUTOSAVE_KEY, 'old');
        await store.clear();
        expect(legacy.getItem(LEGACY_AUTOSAVE_KEY)).toBeNull();
    });
});

type FakeHandle = { [key: string]: unknown }
    & Partial<Record<'onsuccess' | 'onerror' | 'onupgradeneeded' | 'onblocked' | 'oncomplete' | 'onabort', () => void>>;

/** Minimal asynchronous IndexedDB fake covering the calls AutosaveStore makes. */
function fakeIndexedDb(options: { failOpen?: 'error' | 'blocked'; failRequest?: boolean; abort?: boolean } = {}) {
    const data = new Map<string, unknown>();
    const stores = new Set<string>();
    const log: string[] = [];
    const later = (fn: () => void) => setTimeout(fn, 0);
    const factory = {
        open(name: string, version: number) {
            log.push(`open:${name}:${version}`);
            const request: FakeHandle = {};
            const database = {
                objectStoreNames: { contains: (store: string) => stores.has(store) },
                createObjectStore: (store: string) => { stores.add(store); log.push(`create:${store}`); },
                close: () => log.push('close'),
                transaction(store: string, mode: string) {
                    log.push(`tx:${store}:${mode}`);
                    const transaction: FakeHandle = { error: null };
                    transaction.objectStore = () => {
                        const op = (fn: () => unknown) => {
                            const req: FakeHandle = { error: null };
                            later(() => {
                                if (options.failRequest) { req.onerror?.(); return; }
                                req.result = fn();
                                req.onsuccess?.();
                                if (options.abort) transaction.onabort?.();
                                else transaction.oncomplete?.();
                            });
                            return req;
                        };
                        return {
                            get: (key: string) => op(() => data.get(key)),
                            put: (value: unknown, key: string) => op(() => { data.set(key, value); return key; }),
                            delete: (key: string) => op(() => { data.delete(key); return undefined; }),
                        };
                    };
                    return transaction;
                },
            };
            request.result = database;
            later(() => {
                if (options.failOpen === 'error') { request.error = null; request.onerror?.(); return; }
                if (options.failOpen === 'blocked') { request.onblocked?.(); return; }
                if (!stores.size) request.onupgradeneeded?.();
                request.onsuccess?.();
            });
            return request;
        },
    };
    return { factory: factory as unknown as IDBFactory, data, log };
}

describe('createAutosaveStore', () => {
    it('prefers the Electron bridge', async () => {
        const bridge = {
            readAutosave: vi.fn(async () => 'file'),
            writeAutosave: vi.fn(async () => undefined),
            clearAutosave: vi.fn(async () => undefined),
        };
        const store = createAutosaveStore({ electron: bridge, indexedDB: fakeIndexedDb().factory });
        expect(store.kind).toBe('electron-file');
        expect(await store.read()).toBe('file');
        await store.write('x');
        await store.clear();
        expect(bridge.writeAutosave).toHaveBeenCalledWith('x');
        expect(bridge.clearAutosave).toHaveBeenCalledOnce();
    });

    it('falls back to localStorage and keeps its own key on write', async () => {
        const legacy = new MemoryLegacyStorage();
        const store = createAutosaveStore({ localStorage: legacy });
        expect(store.kind).toBe('localstorage-fallback');
        await store.write('local');
        expect(legacy.getItem(LEGACY_AUTOSAVE_KEY)).toBe('local');
        expect(await store.read()).toBe('local');
        await store.clear();
        expect(await store.read()).toBeNull();
    });

    it('throws when no storage exists', () => {
        expect(() => createAutosaveStore({})).toThrow('No autosave storage is available');
    });

    it('round-trips through IndexedDB, creating the store once and closing connections', async () => {
        const idb = fakeIndexedDb();
        const store = createAutosaveStore({ indexedDB: idb.factory });
        expect(store.kind).toBe('indexeddb');
        expect(await store.read()).toBeNull();
        await store.write('saved');
        expect(idb.data.get('active-project')).toBe('saved');
        expect(await store.read()).toBe('saved');
        await store.clear();
        expect(idb.data.size).toBe(0);
        expect(idb.log.filter(l => l.startsWith('create:'))).toEqual(['create:autosaves']);
        expect(idb.log).toContain('tx:autosaves:readwrite');
        expect(idb.log.filter(l => l === 'close')).toHaveLength(4);
    });

    it('treats non-string IndexedDB values as missing', async () => {
        const idb = fakeIndexedDb();
        idb.data.set('active-project', { not: 'a string' });
        expect(await createAutosaveStore({ indexedDB: idb.factory }).read()).toBeNull();
    });

    it('surfaces IndexedDB open, request and transaction failures', async () => {
        await expect(createAutosaveStore({ indexedDB: fakeIndexedDb({ failOpen: 'error' }).factory }).read())
            .rejects.toThrow('Could not open autosave database');
        await expect(createAutosaveStore({ indexedDB: fakeIndexedDb({ failOpen: 'blocked' }).factory }).read())
            .rejects.toThrow('upgrade was blocked');
        const failing = fakeIndexedDb({ failRequest: true });
        await expect(createAutosaveStore({ indexedDB: failing.factory }).write('x'))
            .rejects.toThrow('Autosave database operation failed');
        expect(failing.log).toContain('close');
        await expect(createAutosaveStore({ indexedDB: fakeIndexedDb({ abort: true }).factory }).clear())
            .rejects.toThrow('Autosave database transaction aborted');
    });
});
