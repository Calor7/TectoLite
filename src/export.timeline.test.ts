import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorldFromCurrentTime, exportToPNG, parseImportFile, renderPNGExport, type PNGExportOptions } from './export';
import { CURRENT_SAVE_VERSION } from './migration';
import { PROJECT_LIMITS } from './ProjectIO';
import {
    createDefaultWorldState,
    type AppState,
    type Feature,
    type MapLabel,
    type RiftAxis,
    type TectonicPlate,
    type TripleJunction,
    type WorldState,
} from './types';

afterEach(() => vi.unstubAllGlobals());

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

function feature(id: string, overrides: Partial<Feature> = {}): Feature {
    return { id, type: 'mountain', position: [5, 5], rotation: 0, scale: 1, properties: {}, ...overrides } as Feature;
}

function label(id: string, overrides: Partial<MapLabel> = {}): MapLabel {
    return {
        id, title: id, content: '', anchor: [5, 5], anchorTime: 0, offset: [10, 10],
        color: '#ff0', visible: true, locked: false, expanded: false, ...overrides,
    };
}

function world(currentTime: number, overrides: Partial<WorldState>): WorldState {
    return { ...createDefaultWorldState(), currentTime, ...overrides };
}

function axis(id: string, overrides: Partial<RiftAxis> = {}): RiftAxis {
    return {
        id, groupId: id, plateIdA: 'a', plateIdB: 'b', birthPolyline: [[0, -5], [0, 5]], birthTime: 0,
        state: 'active', isochrons: [], ...overrides,
    };
}

describe('createWorldFromCurrentTime', () => {
    it('keeps living features, shifts their timing, and rebases future stages and events', () => {
        const source = plate('a', {
            features: [
                feature('old', { generatedAt: 10, deathTime: 90 }),
                feature('alive', { generatedAt: 10, deathTime: 150 }),
                feature('timeless'),
            ],
            geometryStages: [
                { time: 0, polygons: [], features: [] },
                { time: 130, polygons: [], features: [feature('later', { generatedAt: 120, deathTime: 200 })] },
                { time: 110, polygons: [], features: [] },
            ],
            events: [
                { id: 'past', time: 50, type: 'split' },
                { id: 'late', time: 140, type: 'split' },
                { id: 'now', time: 100, type: 'split' },
            ] as unknown as TectonicPlate['events'],
        });

        const [result] = createWorldFromCurrentTime(world(100, { plates: [source] })).plates;

        expect(result.features.map(f => [f.id, f.generatedAt, f.deathTime])).toEqual([
            ['alive', 0, 50],
            ['timeless', undefined, undefined],
        ]);
        expect(result.initialFeatures).toBe(result.features);
        expect(result.geometryStages.map(stage => stage.time)).toEqual([0, 10, 30]);
        expect(result.geometryStages[2].features[0]).toMatchObject({ id: 'later', generatedAt: 20, deathTime: 100 });
        expect(result.events.map(event => [event.id, event.time])).toEqual([['now', 0], ['late', 40]]);
    });

    it('drops derived ridge lines, rebases seafloor ages, and keeps death times relative', () => {
        const ridge = { fullSpreadingRateCmYr: 4, oldestBirthTime: 60, youngestBirthTime: 80 };
        const result = createWorldFromCurrentTime(world(100, {
            plates: [
                plate('axis-line', { midOceanRidge: { kind: 'axis', ...ridge } }),
                plate('transform-line', { midOceanRidge: { kind: 'transform', ...ridge } }),
                plate('crust', { midOceanRidge: { kind: 'crust', ...ridge }, deathTime: 180 }),
            ],
        }));

        expect(result.plates.map(p => p.id)).toEqual(['crust']);
        expect(result.plates[0].midOceanRidge).toEqual({ kind: 'crust', ...ridge, oldestBirthTime: -40, youngestBirthTime: -20 });
        expect(result.plates[0].deathTime).toBe(80);
    });

    it('captures ridge-owned plates under unique snapshot IDs and rewrites references to them', () => {
        const result = createWorldFromCurrentTime(world(10, {
            plates: [
                plate('crust', { riftAxisId: 'ridge', locked: true }),
                plate('snapshot-crust'),
                plate('wedge', { junctionId: 'j', locked: true }),
                plate('follower', { linkedToPlateId: 'crust', linkTime: 4 }),
            ],
            labels: [label('pin', { attachedPlateId: 'wedge' })],
            selectedPlateId: 'crust',
            selectedPlateIds: ['crust', 'follower'],
        }));

        expect(result.plates.map(p => p.id)).toEqual(['snapshot-snapshot-crust', 'snapshot-crust', 'snapshot-wedge', 'follower']);
        expect(result.plates[0]).toMatchObject({ riftAxisId: undefined, junctionId: undefined, locked: false });
        expect(result.plates[2]).toMatchObject({ junctionId: undefined, locked: false });
        expect(result.plates[3]).toMatchObject({ linkedToPlateId: 'snapshot-snapshot-crust', linkTime: 0, unlinkTime: undefined });
        expect(result.labels[0]).toMatchObject({ attachedPlateId: 'snapshot-wedge', anchorTime: 0 });
        expect(result.labels[0].anchor[0]).toBeCloseTo(5);
        expect(result.labels[0].anchor[1]).toBeCloseTo(5);
        expect(result.selectedPlateId).toBe('snapshot-snapshot-crust');
        expect(result.selectedPlateIds).toEqual(['snapshot-snapshot-crust', 'follower']);
    });

    it('follows fusion lineage and unborn successors to rebase motion links', () => {
        const result = createWorldFromCurrentTime(world(100, {
            plates: [
                plate('fused-away', { deathTime: 60 }),
                plate('successor', { birthTime: 60, parentPlateIds: ['fused-away', 'other'] }),
                plate('unborn-child', { birthTime: 150, parentPlateId: 'successor' }),
                plate('unborn-orphan', { birthTime: 150 }),
                plate('dead-end', { deathTime: 80 }),
                plate('loop-a', { birthTime: 150, parentPlateId: 'loop-b' }),
                plate('loop-b', { birthTime: 150, parentPlateId: 'loop-a' }),
                plate('via-fusion', { linkedToPlateId: 'fused-away' }),
                plate('via-unborn', { linkedToPlateId: 'unborn-child' }),
                plate('via-orphan', { linkedToPlateId: 'unborn-orphan' }),
                plate('via-dead-end', { linkedToPlateId: 'dead-end' }),
                plate('via-loop', { linkedToPlateId: 'loop-a' }),
                plate('via-missing', { linkedToPlateId: 'nowhere' }),
            ],
        }));
        const link = (id: string) => result.plates.find(p => p.id === id)?.linkedToPlateId;

        expect(link('via-fusion')).toBe('successor');
        expect(link('via-unborn')).toBe('successor');
        expect(link('via-orphan')).toBeUndefined();
        expect(link('via-dead-end')).toBeUndefined();
        expect(link('via-loop')).toBeUndefined();
        expect(link('via-missing')).toBeUndefined();
        expect(result.plates.find(p => p.id === 'via-fusion')).toMatchObject({ linkTime: 0, unlinkTime: undefined });
    });

    it('keeps only live ridge axes on active plates and rebases their timing', () => {
        const recorded = [[1, -5], [1, 5]] as [number, number][];
        const result = createWorldFromCurrentTime(world(100, {
            plates: [plate('a'), plate('b'), plate('gone', { deathTime: 50 })],
            riftAxes: [
                axis('live', { birthTime: 20, frozenTime: 130, deathTime: 170, isochrons: [
                    { time: 40, polyline: [[0, 0], [0, 1]] },
                    { time: 90, polyline: recorded },
                    { time: 140, polyline: [[2, 0], [2, 1]] },
                ] } as Partial<RiftAxis>),
                axis('early-freeze', { frozenTime: 30 }),
                axis('future', { birthTime: 120 }),
                axis('dead', { state: 'dead' }),
                axis('ended', { deathTime: 100 }),
                axis('orphaned', { plateIdB: 'gone' }),
            ],
        }));

        expect(result.riftAxes!.map(a => a.id)).toEqual(['live', 'early-freeze']);
        expect(result.riftAxes![0]).toMatchObject({ birthTime: 0, frozenTime: 30, deathTime: 70, isochrons: [], plateIdA: 'a', plateIdB: 'b' });
        expect(result.riftAxes![0].birthPolyline.length).toBeGreaterThanOrEqual(2);
        expect(result.riftAxes![1]).toMatchObject({ frozenTime: 0, deathTime: undefined });
    });

    it('keeps triple junctions whose axes survive and rebases their recorded vertex history', () => {
        const junction = (id: string, overrides: Partial<TripleJunction>): TripleJunction => ({
            id, axisIds: ['live'], axisJunctionAtStart: [true], birthTime: 0, state: 'active', ...overrides,
        });
        const result = createWorldFromCurrentTime(world(100, {
            plates: [plate('a'), plate('b')],
            riftAxes: [axis('live')],
            tripleJunctions: [
                junction('tracked', { junctionHistory: [
                    { time: 20, point: [0, 0] },
                    { time: 90, point: [1, 1] },
                    { time: 150, point: [2, 2] },
                ] } as Partial<TripleJunction>),
                junction('no-history', { junctionHistory: undefined }),
                junction('unborn', { birthTime: 120 }),
                junction('dead', { state: 'dead' }),
                junction('missing-axis', { axisIds: ['live', 'gone'] }),
            ],
        }));

        expect(result.tripleJunctions!.map(j => j.id)).toEqual(['tracked', 'no-history']);
        expect(result.tripleJunctions![0].birthTime).toBe(0);
        expect(result.tripleJunctions![0].junctionHistory).toEqual([
            { time: 0, point: [1, 1] },
            { time: 50, point: [2, 2] },
        ]);
        expect(result.tripleJunctions![1].junctionHistory).toEqual([]);
    });

    it('detaches labels from plates that are not exported', () => {
        const result = createWorldFromCurrentTime(world(100, {
            plates: [plate('alive'), plate('gone', { deathTime: 50 })],
            labels: [
                label('free', { anchorTime: 40 }),
                label('orphan', { attachedPlateId: 'gone', anchorTime: 40 }),
            ],
            selectedPlateId: null,
            selectedPlateIds: undefined as unknown as string[],
            riftAxes: undefined as unknown as RiftAxis[],
            tripleJunctions: undefined as unknown as TripleJunction[],
        }));

        expect(result.labels.map(l => [l.id, l.attachedPlateId, l.anchorTime])).toEqual([
            ['free', undefined, 0],
            ['orphan', undefined, 0],
        ]);
        expect(result.selectedPlateId).toBeNull();
        expect(result.selectedPlateIds).toEqual([]);
        expect(result.riftAxes).toEqual([]);
        expect(result.tripleJunctions).toEqual([]);
    });

    it('delegates guided scenarios to the scenario trimming rules', () => {
        const scenario = {
            id: 'demo', title: 'Demo', summary: 'Demo', kind: 'future', duration: 100, startAge: 0, sources: [], chapters: [],
        } as unknown as WorldState['scenario'];
        const result = createWorldFromCurrentTime(world(40, {
            scenario,
            plates: [plate('alive'), plate('gone', { deathTime: 30 }), plate('later', { birthTime: 60 })],
        }));

        expect(result.currentTime).toBe(0);
        expect(result.scenario).toMatchObject({ id: 'demo', startAge: -40, duration: 60 });
        expect(result.plates.map(p => p.id)).toEqual(['alive', 'later']);
    });
});

interface Operation { kind: string; color: string; alpha: number; width: number; dash: number[]; text?: string }

function recordingCanvas(width = 1600, height = 800, measure: (text: string) => number = () => 40) {
    const operations: Operation[] = [];
    const saved: Record<string, unknown>[] = [];
    let dash: number[] = [];
    const ctx = {
        fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1, font: '', textAlign: '', textBaseline: '',
        save() { saved.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, globalAlpha: this.globalAlpha, lineWidth: this.lineWidth }); },
        restore() { Object.assign(this, saved.pop()); },
        beginPath() { }, moveTo() { }, lineTo() { }, closePath() { }, arc() { }, roundRect() { }, rotate() { },
        bezierCurveTo() { }, quadraticCurveTo() { }, ellipse() { }, rect() { }, scale() { }, clearRect() { },
        setLineDash(value: number[]) { dash = value; },
        translate() { operations.push({ kind: 'translate', color: '', alpha: this.globalAlpha, width: 0, dash }); },
        measureText(text: string) { return { width: measure(text) }; },
        fillText(text: string) { operations.push({ kind: 'text', color: this.fillStyle, alpha: this.globalAlpha, width: 0, dash, text }); },
        fill() { operations.push({ kind: 'fill', color: this.fillStyle, alpha: this.globalAlpha, width: 0, dash }); },
        fillRect() { operations.push({ kind: 'background', color: this.fillStyle, alpha: this.globalAlpha, width: 0, dash }); },
        stroke() { operations.push({ kind: 'stroke', color: this.strokeStyle, alpha: this.globalAlpha, width: this.lineWidth, dash }); },
    };
    const canvas = { width, height, getContext: () => ctx } as unknown as HTMLCanvasElement;
    return { canvas, operations };
}

function state(worldOverrides: Partial<WorldState> = {}): AppState {
    return {
        world: { ...createDefaultWorldState(), plates: [plate('land', { color: '#80aa60' })], ...worldOverrides },
        viewport: { width: 800, height: 400, scale: 120, rotate: [0, 0, 0], translate: [400, 200] },
        activeTool: 'select', activeFeatureType: 'mountain', drawMode: 'polygon',
        activeLineType: 'divergent', activePolygonType: 'generic',
    };
}

const baseOptions: PNGExportOptions = {
    projection: 'equirectangular', waterMode: 'transparent', plateColorMode: 'native', showGrid: false,
};

function render(options: Partial<PNGExportOptions>, worldOverrides: Partial<WorldState> = {}, measure?: (text: string) => number) {
    const { canvas, operations } = recordingCanvas(1600, 800, measure);
    renderPNGExport(state(worldOverrides), { ...baseOptions, ...options }, canvas);
    return operations;
}

describe('renderPNGExport', () => {
    it('refuses to render without a 2D context', () => {
        const canvas = { width: 10, height: 10, getContext: () => null } as unknown as HTMLCanvasElement;
        expect(() => renderPNGExport(state(), baseOptions, canvas)).toThrow('Could not create the export canvas');
    });

    it('paints the ocean and the globe disc for colored and white orthographic backgrounds', () => {
        const colored = render({ projection: 'orthographic', waterMode: 'color', showBorders: false });
        expect(colored.slice(0, 2).map(op => [op.kind, op.color])).toEqual([['background', '#1a3a4a'], ['fill', '#0f2634']]);
        const white = render({ projection: 'orthographic', waterMode: 'white', showBorders: false });
        expect(white.slice(0, 2).map(op => [op.kind, op.color])).toEqual([['background', '#ffffff'], ['fill', '#f0f0f0']]);
    });

    it('uses a light grid on the ocean color and scales line widths', () => {
        const ops = render({ waterMode: 'color', showGrid: true, showBorders: false });
        expect(ops.at(-1)).toMatchObject({ kind: 'stroke', color: 'rgba(230, 240, 255, 0.4)', width: 2 });
    });

    it('fills land with a single sand color and fades oceanic crust', () => {
        const ops = render({ plateColorMode: 'land' }, {
            plates: [plate('land'), plate('ocean', { type: 'oceanic' })],
            globalOptions: { ...createDefaultWorldState().globalOptions, oceanicCrustOpacity: 0.4 },
        });
        const fills = ops.filter(op => op.kind === 'fill');
        expect(fills.map(op => op.color)).toEqual(['#C2B280', '#C2B280']);
        expect(fills.map(op => op.alpha).sort()).toEqual([0.4, 1]);
    });

    it('draws darker plate outlines on white backgrounds', () => {
        const ops = render({ waterMode: 'white' });
        expect(ops.find(op => op.kind === 'stroke')).toMatchObject({ color: 'rgba(0,0,0,0.5)', width: 2 });
        expect(render({}).find(op => op.kind === 'stroke')?.color).toBe('rgba(0,0,0,0.3)');
    });

    it('strokes geological lines with their type style and a resolution-scaled dash', () => {
        const defaults = createDefaultWorldState().globalOptions;
        const line = plate('fault', {
            type: 'rift', lineType: 'convergent',
            polygons: [{ id: 'fault-line', points: [[0, 0], [10, 10]], closed: false }],
        });
        const ops = render({}, {
            plates: [line],
            globalOptions: { ...defaults, lineTypeDefaults: { ...defaults.lineTypeDefaults!, convergent: { color: '#123456', dash: [4, 2] } } },
        });
        expect(ops).toEqual([expect.objectContaining({ kind: 'stroke', color: '#123456', width: 4, dash: [8, 4] })]);
    });

    it('draws feature symbols with group opacity and hides features outside the timeline', () => {
        const features = [
            feature('now'),
            feature('dead', { deathTime: 50 }),
            feature('unknown-type', { type: 'not-a-symbol' as Feature['type'] }),
        ];
        const worldOverrides: Partial<WorldState> = {
            currentTime: 60,
            plates: [plate('land', { groupId: 'g', features })],
            entityGroups: [{ id: 'g', name: 'G', opacity: 0.5 }],
        };
        const visible = render({ showBorders: false }, worldOverrides).filter(op => op.kind === 'translate');
        expect(visible.map(op => op.alpha)).toEqual([0.5, 0.5]);
        expect(render({ showBorders: false, includeFeatures: false }, worldOverrides).some(op => op.kind === 'translate')).toBe(false);

        const ghosted = render({ showBorders: false }, { ...worldOverrides, showFutureFeatures: true }).filter(op => op.kind === 'translate');
        expect(ghosted.map(op => op.alpha)).toEqual([0.5, 0.14, 0.5]);
    });

    it('skips labels that are hidden or attached to plates that are not alive', () => {
        const ops = render({ showBorders: false }, {
            currentTime: 100,
            plates: [plate('land'), plate('gone', { deathTime: 50 }), plate('unborn', { birthTime: 150 })],
            labels: [
                label('hidden', { visible: false }),
                label('gone-label', { attachedPlateId: 'gone' }),
                label('unborn-label', { attachedPlateId: 'unborn' }),
                label('missing-label', { attachedPlateId: 'missing' }),
                label('riding', { attachedPlateId: 'land' }),
            ],
        });
        expect(ops.filter(op => op.kind === 'text').map(op => op.text)).toEqual(['riding']);
    });

    it('wraps expanded label content, caps it at ten lines, and applies label group opacity', () => {
        const words = Array.from({ length: 12 }, (_, index) => `word${index}`).join(' ');
        const ops = render({ showBorders: false }, {
            labels: [label('note', { expanded: true, content: `${words}\r\n\nshort`, groupId: 'g' })],
            entityGroups: [{ id: 'g', name: 'G', opacity: 0.25 }],
        }, text => text.length * 50);
        const texts = ops.filter(op => op.kind === 'text');
        expect(texts[0]).toMatchObject({ text: 'note', color: '#f3f4f6', alpha: 0.25 });
        expect(texts.slice(1).map(op => op.text)).toEqual([
            'word0', 'word1', 'word2', 'word3', 'word4', 'word5', 'word6', 'word7', 'word8', 'word9',
        ]);
    });

    it('does not draw collapsed label content', () => {
        const ops = render({ showBorders: false }, { labels: [label('note', { content: 'hidden body' })] });
        expect(ops.filter(op => op.kind === 'text').map(op => op.text)).toEqual(['note']);
    });
});

describe('exportToPNG', () => {
    it('renders at the requested size and downloads a timestamped PNG', () => {
        const { canvas, operations } = recordingCanvas(1, 1);
        const link = { download: '', href: '', click: vi.fn() };
        Object.assign(canvas, { toDataURL: vi.fn(() => 'data:image/png;base64,AAAA') });
        vi.stubGlobal('document', { createElement: (tag: string) => (tag === 'canvas' ? canvas : link) });

        exportToPNG(state(), { ...baseOptions, waterMode: 'white' }, 640, 320);

        expect([canvas.width, canvas.height]).toEqual([640, 320]);
        expect(operations[0]).toMatchObject({ kind: 'background', color: '#ffffff' });
        expect(canvas.toDataURL).toHaveBeenCalledWith('image/png');
        expect(link.href).toBe('data:image/png;base64,AAAA');
        expect(link.download).toMatch(/^tectolite-export-\d+\.png$/);
        expect(link.click).toHaveBeenCalledOnce();
    });
});

describe('parseImportFile', () => {
    class FakeReader {
        static mode: 'load' | 'error' = 'load';
        static text = '';
        onload: ((event: { target: { result: string } }) => void) | null = null;
        onerror: (() => void) | null = null;
        readAsText() {
            if (FakeReader.mode === 'error') this.onerror?.();
            else this.onload?.({ target: { result: FakeReader.text } });
        }
    }

    const file = (size: number, name = 'map.json') => ({ size, name }) as File;
    const validProject = () => JSON.stringify({ version: CURRENT_SAVE_VERSION, name: 'Saved name', world: { ...createDefaultWorldState(), plates: [] } });

    it('rejects oversized files before reading them', async () => {
        const reader = vi.fn();
        vi.stubGlobal('FileReader', reader);
        await expect(parseImportFile(file(PROJECT_LIMITS.jsonBytes + 1))).rejects.toThrow(/safety limit/);
        expect(reader).not.toHaveBeenCalled();
    });

    it('parses a valid project through the shared validation seam', async () => {
        FakeReader.mode = 'load';
        FakeReader.text = validProject();
        vi.stubGlobal('FileReader', FakeReader);
        await expect(parseImportFile(file(100))).resolves.toMatchObject({ name: 'Saved name', world: { plates: [] } });
    });

    it('rejects invalid JSON and unreadable files with actionable errors', async () => {
        vi.stubGlobal('FileReader', FakeReader);
        FakeReader.mode = 'load';
        FakeReader.text = '{broken';
        await expect(parseImportFile(file(7))).rejects.toThrow(/not valid JSON/);
        FakeReader.mode = 'error';
        await expect(parseImportFile(file(7))).rejects.toThrow(/Could not read the project file/);
    });
});
