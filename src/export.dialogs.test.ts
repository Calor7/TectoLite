import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultWorldState, type AppState, type TectonicPlate } from './types';

// The node test environment has no DOM. The dialogs only rely on a small slice
// of it, so this file supplies a tiny HTML-aware element model and stubs the
// shared modal surface, field-error helper and file writer at their seams.
const seams = vi.hoisted(() => ({
    dialogOptions: [] as { cancel: () => void; width?: string }[],
    cleanups: 0,
    fieldErrors: [] as { controlId: string; message: string }[],
    saves: [] as { json: string; filename: string }[],
}));

vi.mock('./ui/DialogSurface', () => ({
    mountDialogSurface: (_overlay: unknown, _dialog: unknown, options: { cancel: () => void; width?: string }) => {
        seams.dialogOptions.push(options);
        return () => { seams.cleanups++; };
    },
}));
vi.mock('./ui/Fields', () => ({
    setFieldError: (control: { id: string }, _message: unknown, error: string) => {
        seams.fieldErrors.push({ controlId: control.id, message: error });
    },
}));
vi.mock('./persistence/ProjectSave', () => ({
    saveProjectFile: async (json: string, filename: string) => {
        seams.saves.push({ json, filename });
        return 'saved';
    },
}));

const { exportToJSON, showExportDialog, showImportDialog, showUnifiedExportDialog } = await import('./export');

class FakeLabel {
    htmlFor = '';
}

type Listener = (event: { target: FakeElement; currentTarget: FakeElement }) => void;

class FakeElement {
    id = '';
    name = '';
    type = '';
    value = '';
    checked = false;
    disabled = false;
    hidden = false;
    textContent = '';
    width = 0;
    height = 0;
    focused = false;
    selected = false;
    classes = new Set<string>();
    attributes: Record<string, string> = {};
    style: Record<string, string> = { display: '' };
    elements: FakeElement[] = [];
    parent: FakeElement | null = null;
    previousElementSibling: FakeLabel | null = null;
    private listeners: Record<string, Listener[]> = {};
    private html = '';
    constructor(public tag: string) { }

    get classList() {
        return { add: (name: string) => this.classes.add(name) };
    }

    get innerHTML(): string { return this.html; }
    set innerHTML(html: string) {
        this.html = html;
        this.elements = parseElements(html, this);
    }

    setAttribute(name: string, value: string) { this.attributes[name] = value; }
    getAttribute(name: string) { return this.attributes[name] ?? null; }
    appendChild(child: FakeElement) { child.parent = this; this.elements.push(child, ...child.elements); return child; }
    addEventListener(type: string, listener: Listener) { (this.listeners[type] ??= []).push(listener); }
    focus() { this.focused = true; }
    select() { this.selected = true; }
    getContext(): unknown { return canvasContext(); }

    fire(type: string) {
        const path: FakeElement[] = [this];
        while (path.at(-1)!.parent) path.push(path.at(-1)!.parent!);
        for (const node of path) {
            for (const listener of node.listeners[type] ?? []) listener({ target: this, currentTarget: node });
        }
    }
    click() { this.fire('click'); }

    querySelector(selector: string): FakeElement | null {
        return this.querySelectorAll(selector)[0] ?? null;
    }
    querySelectorAll(selector: string): FakeElement[] {
        if (selector.startsWith('#')) return this.elements.filter(element => element.id === selector.slice(1));
        if (selector === '.format-btn') return this.elements.filter(element => element.classes.has('format-btn'));
        if (selector === 'input[id], select[id]') {
            return this.elements.filter(element => (element.tag === 'input' || element.tag === 'select') && element.id);
        }
        const checked = /^input\[name="([^"]+)"\]:checked$/.exec(selector);
        if (checked) return this.elements.filter(element => element.name === checked[1] && element.checked);
        throw new Error(`Unsupported selector in fake DOM: ${selector}`);
    }
}

function parseElements(html: string, parent: FakeElement): FakeElement[] {
    const elements: FakeElement[] = [];
    let currentSelect: FakeElement | null = null;
    let closedLabel = false;
    for (const match of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/gi)) {
        const [, closing, tag, rawAttributes] = match;
        if (closing) {
            if (tag === 'select') currentSelect = null;
            closedLabel = tag === 'label';
            continue;
        }
        const attributes: Record<string, string> = {};
        for (const attribute of rawAttributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
            attributes[attribute[1]] = attribute[2] ?? '';
        }
        if (tag === 'option' && currentSelect) {
            if (!currentSelect.value || 'selected' in attributes) currentSelect.value = attributes.value;
            closedLabel = false;
            continue;
        }
        const element = new FakeElement(tag);
        element.id = attributes.id ?? '';
        element.name = attributes.name ?? '';
        element.type = attributes.type ?? '';
        element.value = attributes.value ?? '';
        element.checked = 'checked' in attributes;
        element.hidden = 'hidden' in attributes;
        for (const name of (attributes.class ?? '').split(/\s+/).filter(Boolean)) element.classes.add(name);
        if (closedLabel) element.previousElementSibling = new FakeLabel();
        closedLabel = false;
        const display = /display:\s*(none|block)/.exec(attributes.style ?? '');
        if (display) element.style.display = display[1];
        element.parent = parent;
        if (tag === 'select') currentSelect = element;
        if (element.id || element.name || element.classes.size) elements.push(element);
    }
    return elements;
}

let contextFactory: () => unknown = () => null;
const canvasContext = () => contextFactory();
let appended: FakeElement[] = [];

function recordingContext() {
    const noop = () => { };
    return {
        fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, arc: noop,
        roundRect: noop, translate: noop, rotate: noop, setLineDash: noop, clearRect: noop, fill: noop,
        fillRect: noop, stroke: noop, fillText: noop, bezierCurveTo: noop, quadraticCurveTo: noop, ellipse: noop,
        rect: noop, scale: noop, measureText: () => ({ width: 40 }),
    };
}

beforeEach(() => {
    seams.dialogOptions = [];
    seams.cleanups = 0;
    seams.fieldErrors = [];
    seams.saves = [];
    appended = [];
    contextFactory = () => null;
    vi.stubGlobal('HTMLLabelElement', FakeLabel);
    vi.stubGlobal('document', {
        createElement: (tag: string) => new FakeElement(tag),
        body: { appendChild: (element: FakeElement) => { appended.push(element); } },
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function dialogRoot(): FakeElement {
    // The overlay's first appended child is the dialog itself.
    const overlay = appended.at(-1)!;
    const dialog = overlay.elements[0];
    expect(dialog.attributes.role).toBe('dialog');
    return dialog;
}

function el(id: string): FakeElement {
    const element = dialogRoot().querySelector('#' + id);
    if (!element) throw new Error(`Missing #${id}`);
    return element;
}

function chooseRadio(name: string, value: string) {
    for (const element of dialogRoot().elements.filter(candidate => candidate.name === name)) {
        element.checked = element.value === value;
    }
}

async function pending<T>(promise: Promise<T>): Promise<'pending' | T> {
    return Promise.race([promise, new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), 0))]);
}

describe('showExportDialog', () => {
    it('saves the whole timeline under the suggested dated name by default', async () => {
        const result = showExportDialog(12.345);
        const dialog = dialogRoot();
        expect(dialog.innerHTML).toContain('From current time (12.3 Ma)');
        el('export-confirm').click();
        await expect(result).resolves.toEqual({
            mode: 'entire_timeline',
            filename: `TectoLite-${new Date().toISOString().split('T')[0]}`,
        });
        expect(seams.cleanups).toBe(1);
    });

    it('focuses and selects the file name after opening', async () => {
        vi.useFakeTimers();
        void showExportDialog();
        const name = el('export-filename');
        expect(name.selected).toBe(false);
        vi.advanceTimersByTime(50);
        expect(name.selected).toBe(true);
    });

    it('blocks an empty file name, clears the error on typing, and saves from the current time', async () => {
        const result = showExportDialog(40);
        const name = el('export-filename');
        name.value = '   ';
        el('export-confirm').click();
        expect(seams.fieldErrors).toEqual([{ controlId: 'export-filename', message: 'Enter a project file name.' }]);
        expect(name.focused).toBe(true);
        expect(await pending(result)).toBe('pending');

        name.value = '  Late Cretaceous ';
        name.fire('input');
        expect(seams.fieldErrors.at(-1)).toEqual({ controlId: 'export-filename', message: '' });
        chooseRadio('export-mode', 'from_current_time');
        el('export-confirm').click();
        await expect(result).resolves.toEqual({ mode: 'from_current_time', filename: 'Late Cretaceous' });
    });

    it('resolves null on cancel and ignores later confirms or dismissals', async () => {
        const result = showExportDialog();
        el('export-cancel').click();
        el('export-confirm').click();
        seams.dialogOptions[0].cancel();
        await expect(result).resolves.toBeNull();
        expect(seams.cleanups).toBe(1);
    });
});

describe('showImportDialog', () => {
    it('escapes the file name and defaults to replacing the current simulation', async () => {
        const result = showImportDialog('<script>alert(1)</script>.json', 3, 7.25);
        const dialog = dialogRoot();
        expect(dialog.innerHTML).toContain('&lt;script&gt;alert(1)&lt;/script&gt;.json');
        expect(dialog.innerHTML).not.toContain('<script>');
        expect(dialog.innerHTML).toContain('3 plate(s) found');
        expect(dialog.innerHTML).toContain('At current time (7.3 Ma)');
        expect(dialog.querySelector('input[name="import-mode"]:checked')!.focused).toBe(true);
        el('import-confirm').click();
        await expect(result).resolves.toBe('replace_current');
    });

    it('returns the chosen merge location and settles only once', async () => {
        const result = showImportDialog('map.json', 1, 0);
        chooseRadio('import-mode', 'at_current_time');
        el('import-confirm').click();
        el('import-cancel').click();
        await expect(result).resolves.toBe('at_current_time');
        expect(seams.cleanups).toBe(1);
    });

    it('resolves null when cancelled', async () => {
        const result = showImportDialog('map.json', 1, 0);
        seams.dialogOptions[0].cancel();
        el('import-confirm').click();
        await expect(result).resolves.toBeNull();
    });
});

function plate(id: string, overrides: Partial<TectonicPlate> = {}): TectonicPlate {
    const polygons = [{ id: `${id}-poly`, points: [[0, 0], [10, 0], [10, 10]] as [number, number][], closed: true }];
    return {
        id, name: id, type: 'continental', color: '#4a9c6d', zIndex: 0,
        birthTime: 0, deathTime: null, visible: true, locked: false, center: [5, 5],
        polygons, features: [], initialPolygons: polygons, initialFeatures: [],
        motionSegments: [{ time: 0, eulerPole: { position: [0, 90], rate: 0 } }],
        geometryStages: [{ time: 0, polygons, features: [] }],
        events: [], connectedRiftIds: [], ...overrides,
    } as TectonicPlate;
}

function appState(currentTime = 0): AppState {
    return {
        world: { ...createDefaultWorldState(), currentTime, plates: [plate('a'), plate('late', { birthTime: 50 })] },
        viewport: { width: 800, height: 400, scale: 120, rotate: [0, 0, 0], translate: [400, 200] },
        activeTool: 'select', activeFeatureType: 'mountain', drawMode: 'polygon',
        activeLineType: 'divergent', activePolygonType: 'generic',
    };
}

describe('exportToJSON', () => {
    it('reports a cancelled save without writing a file', async () => {
        const result = exportToJSON(appState());
        el('export-cancel').click();
        await expect(result).resolves.toBe('cancelled');
        expect(seams.saves).toEqual([]);
    });

    it('writes the full timeline with a filesystem-safe name and keeps camera views', async () => {
        const state = appState(25);
        const views = [{ name: 'Pacific', scale: 300, rotate: [160, 0, 0] as [number, number, number] }];
        const result = exportToJSON(state, views);
        el('export-filename').value = 'My map: v2/final';
        el('export-confirm').click();
        await expect(result).resolves.toBe('saved');

        const [{ json, filename }] = seams.saves;
        expect(filename).toBe('My_map__v2_final.json');
        const saved = JSON.parse(json);
        expect(saved).toMatchObject({ name: 'My map: v2/final', exportMode: 'entire_timeline', exportedAtTime: 25, activeTool: 'select', activeFeatureType: 'mountain' });
        expect(saved.cameraViews).toEqual(views);
        expect(saved.world.currentTime).toBe(25);
        expect(saved.world.plates.map((p: TectonicPlate) => p.id)).toEqual(['a', 'late']);
    });

    it('rebases a current-time save to zero and omits an empty camera list', async () => {
        const result = exportToJSON(appState(25), []);
        chooseRadio('export-mode', 'from_current_time');
        el('export-confirm').click();
        await result;

        const saved = JSON.parse(seams.saves[0].json);
        expect(saved.exportMode).toBe('from_current_time');
        expect(saved.exportedAtTime).toBe(25);
        expect(saved.world.currentTime).toBe(0);
        expect(saved.world.plates.map((p: TectonicPlate) => p.id)).toEqual(['a']);
        expect(saved).not.toHaveProperty('cameraViews');
    });
});

describe('showUnifiedExportDialog', () => {
    it('defaults to a 1920x1080 PNG with every layer and the ocean background', async () => {
        const result = showUnifiedExportDialog();
        expect(seams.dialogOptions[0].width).toBe('980px');
        expect(el('fmt-png').attributes['aria-pressed']).toBe('true');
        expect(el('fmt-qgis').attributes['aria-pressed']).toBe('false');
        expect(el('export-format-help').textContent).toMatch(/^PNG is a flat image/);
        expect(el('export-confirm').textContent).toBe('Export PNG');
        expect(el('png-preview-panel').hidden).toBe(true);
        expect(el('png-match-view').hidden).toBe(true);
        expect(el('fmt-png').focused).toBe(true);
        expect(el('export-width').attributes['aria-invalid']).toBe('false');
        el('export-confirm').click();
        await expect(result).resolves.toEqual({
            format: 'png', projection: 'orthographic', waterMode: 'color', plateColorMode: 'native',
            showGrid: true, gridOnTop: true, showBorders: true, includeLines: true, includeFeatures: true,
            includeLabels: true, width: 1920, height: 1080,
        });
    });

    it('pairs field labels with their controls', () => {
        void showUnifiedExportDialog();
        const label = el('export-projection').previousElementSibling as FakeLabel;
        expect(label).toBeInstanceOf(FakeLabel);
        expect(label.htmlFor).toBe('export-projection');
    });

    it('honors caller defaults and disables grid placement when the grid is off', async () => {
        const result = showUnifiedExportDialog({ projection: 'mollweide', showGrid: false, includeFeatures: false });
        expect(el('png-grid-position').disabled).toBe(true);
        el('png-grid-position').value = 'below';
        el('png-background').value = 'white';
        el('png-colors').value = 'land';
        el('png-show-grid').checked = true;
        el('png-show-grid').fire('input');
        expect(el('png-grid-position').disabled).toBe(false);
        el('export-confirm').click();
        await expect(result).resolves.toMatchObject({
            projection: 'mollweide', showGrid: true, gridOnTop: false, includeFeatures: false,
            waterMode: 'white', plateColorMode: 'land',
        });
    });

    it('switches to heightmap options and exports their own projection and size', async () => {
        const result = showUnifiedExportDialog();
        el('fmt-heightmap').click();
        expect(el('options-png').style.display).toBe('none');
        expect(el('options-heightmap').style.display).toBe('block');
        expect(el('options-qgis').style.display).toBe('none');
        expect(el('fmt-heightmap').style.borderColor).toBe('var(--accent-primary)');
        expect(el('fmt-png').style.borderColor).toBe('var(--border-default)');
        expect(el('export-confirm').textContent).toBe('Export heightmap');
        expect(el('export-format-help').textContent).toMatch(/grayscale elevation/);
        el('hm-projection').value = 'robinson';
        el('export-confirm').click();
        await expect(result).resolves.toEqual({ format: 'heightmap', projection: 'robinson', width: 4096, height: 2048 });
    });

    it('exports a GeoPackage with the optional heightmap toggle', async () => {
        const result = showUnifiedExportDialog();
        el('fmt-qgis').click();
        expect(el('export-confirm').textContent).toBe('Export GeoPackage');
        el('qgis-heightmap').checked = false;
        el('export-confirm').click();
        await expect(result).resolves.toEqual({
            format: 'qgis', projection: 'equirectangular', includeHeightmap: false, width: 2048, height: 1024,
        });
    });

    it('hands editable project saves straight to the save flow', async () => {
        const result = showUnifiedExportDialog();
        el('fmt-project').click();
        await expect(result).resolves.toEqual({ format: 'project' });
        expect(seams.cleanups).toBe(1);
    });

    it.each([
        ['0', '1080'],
        ['1920.5', '1080'],
        ['16385', '1080'],
        ['16384', '16384'],
    ])('rejects invalid PNG dimensions %s x %s', async (width, height) => {
        const result = showUnifiedExportDialog();
        el('export-width').value = width;
        el('export-height').value = height;
        el('export-height').fire('input');
        expect(el('export-confirm').disabled).toBe(true);
        expect(el('export-error').hidden).toBe(false);
        expect(el('export-error').textContent).toMatch(/whole pixel dimensions from 1 to 16,384/);
        expect(el('export-width').attributes['aria-invalid']).toBe('true');
        expect(el('png-preview-caption').textContent).toMatch(/Last valid preview/);
        el('export-confirm').click();
        expect(await pending(result)).toBe('pending');
        el('export-cancel').click();
        await expect(result).resolves.toBeNull();
    });

    it('validates the active format dimensions only', async () => {
        const result = showUnifiedExportDialog();
        el('export-width').value = '0';
        el('fmt-qgis').click();
        expect(el('export-confirm').disabled).toBe(false);
        el('qgis-height').value = '-4';
        el('qgis-height').fire('input');
        expect(el('export-confirm').disabled).toBe(true);
        expect(el('qgis-height').attributes['aria-invalid']).toBe('true');
        seams.dialogOptions[0].cancel();
        await expect(result).resolves.toBeNull();
    });

    it('applies presets and drops back to custom after a manual edit', async () => {
        const result = showUnifiedExportDialog();
        const preset = el('png-preset');
        preset.value = 'print';
        preset.fire('change');
        expect([el('export-width').value, el('export-height').value]).toEqual(['4096', '2160']);
        preset.value = 'presentation';
        preset.fire('change');
        expect([el('export-width').value, el('export-height').value]).toEqual(['1920', '1080']);
        preset.fire('input');
        expect(preset.value).toBe('presentation');

        preset.value = 'editing';
        preset.fire('change');
        expect([el('export-width').value, el('export-height').value]).toEqual(['4096', '2048']);
        expect(el('png-background').value).toBe('transparent');
        for (const id of ['png-show-grid', 'png-show-borders', 'png-include-lines', 'png-include-features', 'png-include-labels']) {
            expect(el(id).checked).toBe(false);
        }
        preset.value = 'custom';
        preset.fire('change');
        expect(el('export-width').value).toBe('4096');

        preset.value = 'print';
        el('export-width').value = '1000';
        el('export-width').fire('input');
        expect(preset.value).toBe('custom');
        el('export-confirm').click();
        await expect(result).resolves.toMatchObject({
            waterMode: 'transparent', showGrid: false, showBorders: false, includeLines: false,
            includeFeatures: false, includeLabels: false, width: 1000, height: 2048,
        });
    });

    it('renders a reduced live preview and can match the current view proportions', async () => {
        contextFactory = recordingContext;
        const result = showUnifiedExportDialog(undefined, appState());
        expect(el('png-preview-panel').hidden).toBe(false);
        expect(el('png-match-view').hidden).toBe(false);
        const preview = el('png-preview');
        expect([preview.width, preview.height]).toEqual([427, 240]);
        expect(el('png-preview-caption').textContent).toBe('1920 × 1080 px · Current map view · Preview at reduced size');

        el('png-preset').value = 'print';
        el('png-match-view').click();
        expect(el('export-height').value).toBe('960');
        expect(el('png-preset').value).toBe('custom');
        expect([preview.width, preview.height]).toEqual([480, 240]);

        el('fmt-heightmap').click();
        expect(el('png-preview-panel').hidden).toBe(true);
        el('fmt-png').click();
        el('export-confirm').click();
        await expect(result).resolves.toMatchObject({ width: 1920, height: 960 });
    });

    it('shows preview rendering failures and blocks the export', async () => {
        const result = showUnifiedExportDialog(undefined, appState());
        expect(el('export-error').hidden).toBe(false);
        expect(el('export-error').textContent).toBe('Could not create the export canvas. Try a smaller resolution.');
        expect(el('export-confirm').disabled).toBe(true);
        el('export-confirm').click();
        expect(await pending(result)).toBe('pending');

        contextFactory = () => { throw 'not an error'; };
        el('export-width').fire('input');
        expect(el('export-error').textContent).toBe('Could not render the preview.');
        el('export-cancel').click();
        await expect(result).resolves.toBeNull();
    });
});
