import { describe, expect, it, vi } from 'vitest';
import {
    applyUiColorPreferences,
    bindUiColorPreferences,
    DEFAULT_UI_COLOR_PREFERENCES,
    getUiColorVariables,
    loadUiColorPreferences,
    saveUiColorPreferences,
    type UiColorPreferences,
} from './UiColorPreferences';

function memoryStorage(initial?: string) {
    let value = initial ?? null;
    return {
        getItem: () => value,
        setItem: (_key: string, next: string) => { value = next; },
        value: () => value,
    };
}

describe('UI color preferences', () => {
    it('uses built-in theme colors by default', () => {
        expect(loadUiColorPreferences(memoryStorage())).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        expect(getUiColorVariables(DEFAULT_UI_COLOR_PREFERENCES)).toEqual({});
    });

    it('round-trips saved custom colors', () => {
        const storage = memoryStorage();
        const preferences: UiColorPreferences = {
            useDefaults: false,
            colors: {
                background: '#101820',
                surface: '#203040',
                controls: '#304050',
                text: '#ffffff',
                accent: '#26c6da',
            },
            canvasMotion: {
                normalColor: '#f8f8f8',
                useSpeedGradient: true,
                highSpeedColor: '#ff2244',
                normalSpeedMaxCmYr: 12,
                highSpeedCmYr: 28,
                outlineStartSpeedCmYr: 30,
                outlineFullSpeedCmYr: 33,
            },
        };

        saveUiColorPreferences(storage, preferences);
        expect(loadUiColorPreferences(storage)).toEqual(preferences);
        expect(getUiColorVariables(preferences)).toMatchObject({
            '--bg-dark': '#101820',
            '--bg-surface': '#203040',
            '--bg-elevated': '#304050',
            '--text-primary': '#ffffff',
            '--accent-primary': '#26c6da',
        });
    });

    it('rejects malformed saved colors instead of injecting CSS values', () => {
        const storage = memoryStorage(JSON.stringify({
            useDefaults: false,
            colors: { background: 'red; display:none' },
        }));

        expect(loadUiColorPreferences(storage)).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
    });

    it('applies custom variables and clears them when defaults take precedence', () => {
        const values = new Map<string, string>();
        const target = {
            style: {
                setProperty: (name: string, value: string) => values.set(name, value),
                removeProperty: (name: string) => values.delete(name),
            },
        } as unknown as HTMLElement;
        const custom: UiColorPreferences = {
            useDefaults: false,
            colors: {
                background: '#101820',
                surface: '#203040',
                controls: '#304050',
                text: '#ffffff',
                accent: '#263238',
            },
            canvasMotion: DEFAULT_UI_COLOR_PREFERENCES.canvasMotion,
        };

        applyUiColorPreferences(target, custom);
        expect(values.get('--bg-dark')).toBe('#101820');
        expect(values.get('--motion-unit-color')).toBe('#ffffff');
        expect(values.get('--accent-contrast')).toBe('#ffffff');

        applyUiColorPreferences(target, DEFAULT_UI_COLOR_PREFERENCES);
        expect(values.size).toBe(0);
    });

    it('adds default canvas-label settings when loading an older saved palette', () => {
        const storage = memoryStorage(JSON.stringify({
            useDefaults: false,
            colors: {
                background: '#101820',
                surface: '#203040',
                controls: '#304050',
                text: '#ffffff',
                accent: '#26c6da',
            },
        }));

        expect(loadUiColorPreferences(storage).canvasMotion).toEqual(
            DEFAULT_UI_COLOR_PREFERENCES.canvasMotion
        );
    });

    it('migrates known legacy warning thresholds while preserving colors and enablement', () => {
        const legacyCanvasMotion = {
            normalColor: '#fefefe',
            useSpeedGradient: true,
            highSpeedColor: '#ee2233',
            normalSpeedMaxCmYr: 18,
            highSpeedCmYr: 20,
            outlineFullSpeedCmYr: 25,
        };
        const storage = memoryStorage(JSON.stringify({
            useDefaults: true,
            colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors },
            canvasMotion: legacyCanvasMotion,
        }));

        expect(loadUiColorPreferences(storage).canvasMotion).toEqual({
            ...DEFAULT_UI_COLOR_PREFERENCES.canvasMotion,
            normalColor: '#fefefe',
            useSpeedGradient: true,
            highSpeedColor: '#ee2233',
        });
    });

    it('rejects malformed canvas-label colors and speed ranges', () => {
        const base = {
            useDefaults: false,
            colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors },
            canvasMotion: { ...DEFAULT_UI_COLOR_PREFERENCES.canvasMotion },
        };
        const invalidCanvasSettings = [
            { ...base.canvasMotion, normalColor: 'white' },
            { ...base.canvasMotion, highSpeedColor: 'rgb(255, 0, 0)' },
            { ...base.canvasMotion, useSpeedGradient: 'yes' },
            { ...base.canvasMotion, normalSpeedMaxCmYr: -1 },
            { ...base.canvasMotion, highSpeedCmYr: base.canvasMotion.normalSpeedMaxCmYr },
            { ...base.canvasMotion, highSpeedCmYr: 1001 },
            { ...base.canvasMotion, outlineStartSpeedCmYr: base.canvasMotion.highSpeedCmYr - 1 },
            { ...base.canvasMotion, outlineFullSpeedCmYr: base.canvasMotion.outlineStartSpeedCmYr },
            { ...base.canvasMotion, outlineFullSpeedCmYr: 1001 },
        ];

        for (const canvasMotion of invalidCanvasSettings) {
            const storage = memoryStorage(JSON.stringify({ ...base, canvasMotion }));
            expect(loadUiColorPreferences(storage)).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        }
    });

    it('falls back to defaults for unreadable storage and non-object JSON', () => {
        const throwing = { getItem: () => { throw new Error('denied'); } };
        expect(loadUiColorPreferences(throwing)).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        expect(loadUiColorPreferences(memoryStorage('not json'))).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        expect(loadUiColorPreferences(memoryStorage('42'))).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        expect(loadUiColorPreferences(memoryStorage(JSON.stringify({ useDefaults: 'no', colors: {} }))))
            .toEqual(DEFAULT_UI_COLOR_PREFERENCES);
        expect(loadUiColorPreferences(memoryStorage(JSON.stringify({
            useDefaults: false, colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors }, canvasMotion: 'bad',
        })))).toEqual(DEFAULT_UI_COLOR_PREFERENCES);
    });

    it('derives missing outline thresholds from the high-speed threshold and lowercases colors', () => {
        const storage = memoryStorage(JSON.stringify({
            useDefaults: false,
            colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors, accent: '#ABCDEF' },
            canvasMotion: {
                normalColor: '#AABBCC', useSpeedGradient: false, highSpeedColor: '#DDEEFF',
                normalSpeedMaxCmYr: 4, highSpeedCmYr: 9,
            },
        }));
        const loaded = loadUiColorPreferences(storage);
        expect(loaded.colors.accent).toBe('#abcdef');
        expect(loaded.canvasMotion).toEqual({
            normalColor: '#aabbcc', useSpeedGradient: false, highSpeedColor: '#ddeeff',
            normalSpeedMaxCmYr: 4, highSpeedCmYr: 9, outlineStartSpeedCmYr: 9, outlineFullSpeedCmYr: 14,
        });
    });

    it('migrates the second known legacy threshold set', () => {
        const storage = memoryStorage(JSON.stringify({
            useDefaults: true,
            colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors },
            canvasMotion: {
                normalColor: '#010203', useSpeedGradient: false, highSpeedColor: '#040506',
                normalSpeedMaxCmYr: 6, highSpeedCmYr: 15, outlineFullSpeedCmYr: 20,
            },
        }));
        expect(loadUiColorPreferences(storage).canvasMotion).toEqual({
            ...DEFAULT_UI_COLOR_PREFERENCES.canvasMotion,
            normalColor: '#010203', useSpeedGradient: false, highSpeedColor: '#040506',
        });
    });

    it('does not save invalid preferences and tolerates storage write failures', () => {
        const storage = memoryStorage();
        saveUiColorPreferences(storage, { ...DEFAULT_UI_COLOR_PREFERENCES, colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors, text: 'x' } });
        expect(storage.value()).toBeNull();
        expect(() => saveUiColorPreferences(
            { setItem: () => { throw new Error('quota'); } }, DEFAULT_UI_COLOR_PREFERENCES
        )).not.toThrow();
    });

    it('picks a dark contrast color for light accents', () => {
        const vars = getUiColorVariables({
            ...DEFAULT_UI_COLOR_PREFERENCES, useDefaults: false,
            colors: { ...DEFAULT_UI_COLOR_PREFERENCES.colors, accent: '#ffff80' },
        });
        expect(vars['--accent-contrast']).toBe('#11181d');
        expect(vars['--bg-hover']).toBe('color-mix(in srgb, #ffff80 24%, #252f3e)');
    });
});

class FakeInput {
    value = '';
    checked = false;
    disabled = false;
    listeners = new Map<string, Set<EventListener>>();
    addEventListener(type: string, listener: EventListener) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
    }
    removeEventListener(type: string, listener: EventListener) { this.listeners.get(type)?.delete(listener); }
    fire(type: string) { this.listeners.get(type)?.forEach(listener => listener({ target: this } as unknown as Event)); }
    listenerCount() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
}

const IDS = [
    'check-use-default-ui-colors', 'ui-color-custom-fields', 'canvas-motion-normal-color',
    'check-canvas-motion-speed-gradient', 'canvas-motion-gradient-fields', 'canvas-motion-high-speed-color',
    'canvas-motion-normal-speed-max', 'canvas-motion-high-speed', 'canvas-motion-outline-start-speed',
    'canvas-motion-outline-full-speed', 'ui-color-background', 'ui-color-surface', 'ui-color-controls',
    'ui-color-text', 'ui-color-accent',
];

function fakeDocument(missing: string[] = []) {
    const elements = new Map(IDS.filter(id => !missing.includes(id)).map(id => [id, new FakeInput()]));
    const styles = new Map<string, string>();
    const root = {
        getElementById: (id: string) => elements.get(id) ?? null,
        body: {
            style: {
                setProperty: (name: string, value: string) => styles.set(name, value),
                removeProperty: (name: string) => styles.delete(name),
            },
        },
    } as unknown as Document;
    return { root, el: (id: string) => elements.get(id)!, styles, elements };
}

function fullStorage(initial?: string) {
    const saved: string[] = [];
    let value = initial ?? null;
    return {
        saved,
        storage: {
            getItem: () => value,
            setItem: (_key: string, next: string) => { value = next; saved.push(next); },
        },
        current: () => (value ? JSON.parse(value) as UiColorPreferences : null),
    };
}

describe('bindUiColorPreferences', () => {
    it('renders stored preferences into the controls and applies them', () => {
        const ui = fakeDocument();
        const store = fullStorage();
        const applied = vi.fn();
        bindUiColorPreferences(ui.root, store.storage, applied);
        expect(ui.el('check-use-default-ui-colors').checked).toBe(true);
        expect(ui.el('ui-color-custom-fields').disabled).toBe(true);
        expect(ui.el('ui-color-accent').value).toBe('#00bde3');
        expect(ui.el('canvas-motion-high-speed').value)
            .toBe(String(DEFAULT_UI_COLOR_PREFERENCES.canvasMotion.highSpeedCmYr));
        expect(ui.el('canvas-motion-gradient-fields').disabled)
            .toBe(!DEFAULT_UI_COLOR_PREFERENCES.canvasMotion.useSpeedGradient);
        expect(applied).toHaveBeenCalledWith(DEFAULT_UI_COLOR_PREFERENCES);
        expect(ui.styles.size).toBe(0);
    });

    it('switches to custom colors on a valid color input and ignores invalid values', () => {
        const ui = fakeDocument();
        const store = fullStorage();
        bindUiColorPreferences(ui.root, store.storage);
        const accent = ui.el('ui-color-accent');
        accent.value = 'nope';
        accent.fire('input');
        expect(store.saved).toHaveLength(0);
        accent.value = '#FF0000';
        accent.fire('input');
        expect(store.current()?.useDefaults).toBe(false);
        expect(store.current()?.colors.accent).toBe('#ff0000');
        expect(ui.styles.get('--accent-primary')).toBe('#ff0000');
        expect(ui.el('check-use-default-ui-colors').checked).toBe(false);

        const check = ui.el('check-use-default-ui-colors');
        check.checked = true;
        check.fire('change');
        expect(store.current()?.useDefaults).toBe(true);
        expect(ui.styles.size).toBe(0);
    });

    it('updates canvas motion colors and gradient, restoring controls after invalid input', () => {
        const ui = fakeDocument();
        const store = fullStorage();
        bindUiColorPreferences(ui.root, store.storage);
        const normal = ui.el('canvas-motion-normal-color');
        normal.value = '#123ABC';
        normal.fire('input');
        expect(store.current()?.canvasMotion.normalColor).toBe('#123abc');

        const high = ui.el('canvas-motion-high-speed-color');
        high.value = 'red';
        high.fire('input');
        expect(high.value).toBe(DEFAULT_UI_COLOR_PREFERENCES.canvasMotion.highSpeedColor);
        expect(store.saved).toHaveLength(1);
        high.value = '#00FF00';
        high.fire('input');
        expect(store.current()?.canvasMotion.highSpeedColor).toBe('#00ff00');

        const gradient = ui.el('check-canvas-motion-speed-gradient');
        gradient.checked = !DEFAULT_UI_COLOR_PREFERENCES.canvasMotion.useSpeedGradient;
        gradient.fire('change');
        expect(store.current()?.canvasMotion.useSpeedGradient).toBe(gradient.checked);
        expect(ui.el('canvas-motion-gradient-fields').disabled).toBe(!gradient.checked);
    });

    it('validates speed thresholds: input keeps drafts, change restores the last valid set', () => {
        const ui = fakeDocument();
        const store = fullStorage();
        bindUiColorPreferences(ui.root, store.storage);
        const set = (normal: number, high: number, start: number, full: number) => {
            ui.el('canvas-motion-normal-speed-max').value = String(normal);
            ui.el('canvas-motion-high-speed').value = String(high);
            ui.el('canvas-motion-outline-start-speed').value = String(start);
            ui.el('canvas-motion-outline-full-speed').value = String(full);
        };
        set(5, 10, 12, 20);
        ui.el('canvas-motion-high-speed').fire('input');
        expect(store.current()?.canvasMotion).toMatchObject({
            normalSpeedMaxCmYr: 5, highSpeedCmYr: 10, outlineStartSpeedCmYr: 12, outlineFullSpeedCmYr: 20,
        });

        set(5, 3, 12, 20); // high below normal: invalid draft
        ui.el('canvas-motion-normal-speed-max').fire('input');
        expect(ui.el('canvas-motion-high-speed').value).toBe('3');
        ui.el('canvas-motion-outline-start-speed').fire('input');
        ui.el('canvas-motion-outline-full-speed').fire('input');
        ui.el('canvas-motion-high-speed').fire('change');
        expect(ui.el('canvas-motion-high-speed').value).toBe('10');
        expect(store.saved).toHaveLength(1);

        set(1, 2, 3, 4);
        for (const id of ['canvas-motion-normal-speed-max', 'canvas-motion-outline-start-speed', 'canvas-motion-outline-full-speed']) {
            ui.el(id).fire('change');
        }
        expect(store.current()?.canvasMotion.outlineFullSpeedCmYr).toBe(4);
    });

    it('works with missing controls and removes every listener on destroy', () => {
        const partial = fakeDocument(IDS.filter(id => id !== 'ui-color-text'));
        const store = fullStorage();
        const binding = bindUiColorPreferences(partial.root, store.storage);
        partial.el('ui-color-text').value = '#010101';
        partial.el('ui-color-text').fire('input');
        expect(store.current()?.colors.text).toBe('#010101');

        const ui = fakeDocument();
        const full = bindUiColorPreferences(ui.root, fullStorage().storage);
        expect([...ui.elements.values()].reduce((n, e) => n + e.listenerCount(), 0)).toBe(17); // speed fields bind input + change
        full.destroy();
        binding.destroy();
        expect([...ui.elements.values()].reduce((n, e) => n + e.listenerCount(), 0)).toBe(0);
        expect(partial.el('ui-color-text').listenerCount()).toBe(0);
    });
});
