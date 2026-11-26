import { describe, expect, it } from 'vitest';
import { CURRENT_SAVE_VERSION } from './migration';
import { assertProjectFileSize, parseProjectText, PROJECT_LIMITS, ProjectFileError } from './ProjectIO';
import { createDefaultWorldState, type TectonicPlate } from './types';
import { escapeHtml } from './ui/safeHtml';

function makePlate(name = 'Safe plate'): TectonicPlate {
    const polygon = { id: 'poly-1', points: [[0, 0], [2, 0], [1, 1]] as [number, number][], closed: true };
    return {
        id: 'plate-1',
        name,
        color: '#4a9c6d',
        center: [1, 0.3],
        birthTime: 0,
        deathTime: null,
        visible: true,
        locked: false,
        polygons: [polygon],
        initialPolygons: [polygon],
        features: [],
        initialFeatures: [],
        motionSegments: [{ time: 0, eulerPole: { position: [0, 90], rate: 0 } }],
        geometryStages: [{ time: 0, polygons: [polygon], features: [] }],
        connectedRiftIds: [],
        events: [],
    } as TectonicPlate;
}

function project(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const world = createDefaultWorldState();
    world.plates = [makePlate()];
    return { version: CURRENT_SAVE_VERSION, name: 'Project', world, ...overrides };
}

describe('ProjectIO', () => {
    it('keeps untrusted display text as literal data and provides safe HTML interpolation', () => {
        const malicious = '<img src=x onerror="globalThis.pwned=true">';
        const raw = project();
        (raw.world as ReturnType<typeof createDefaultWorldState>).plates[0].name = malicious;

        const loaded = parseProjectText(JSON.stringify(raw));

        expect(loaded.world.plates[0].name).toBe(malicious);
        expect(escapeHtml(loaded.world.plates[0].name)).toBe('&lt;img src=x onerror=&quot;globalThis.pwned=true&quot;&gt;');
    });

    it('rejects future versions before migration', () => {
        expect(() => parseProjectText(JSON.stringify(project({ version: CURRENT_SAVE_VERSION + 1 }))))
            .toThrow(/newer than this app supports/);
    });

    it('rejects malformed and non-finite coordinates', () => {
        const raw = JSON.stringify(project()).replace('[[0,0],[2,0],[1,1]]', '[[0,0],[2,1e400],[1,1]]');
        expect(() => parseProjectText(raw)).toThrow(/finite number/);
    });

    it('rejects excessive entity counts', () => {
        const raw = project();
        (raw.world as ReturnType<typeof createDefaultWorldState>).entityGroups = Array.from(
            { length: PROJECT_LIMITS.groups + 1 },
            (_, index) => ({ id: `group-${index}`, name: `Group ${index}` }),
        );
        expect(() => parseProjectText(JSON.stringify(raw))).toThrow(/too many items/);
    });

    it('rejects oversized files and display strings before use', () => {
        expect(() => assertProjectFileSize(PROJECT_LIMITS.jsonBytes + 1)).toThrow(/safety limit/);
        const raw = project();
        (raw.world as ReturnType<typeof createDefaultWorldState>).plates[0].name = 'x'.repeat(PROJECT_LIMITS.name + 1);
        expect(() => parseProjectText(JSON.stringify(raw))).toThrow(/too long/);
    });

    it('repairs oversized automatic operation names from older saves', () => {
        const raw = project();
        const plate = (raw.world as ReturnType<typeof createDefaultWorldState>).plates[0];
        plate.name = `${'x'.repeat(PROJECT_LIMITS.name)} (Fused)`;

        const loaded = parseProjectText(JSON.stringify(raw));

        expect(loaded.world.plates[0].name).toHaveLength(PROJECT_LIMITS.name);
        expect(loaded.world.plates[0].name).toMatch(/ \(Fused\)$/);
    });

    it('rejects executable or oversized embedded image formats', () => {
        const raw = project();
        (raw.world as ReturnType<typeof createDefaultWorldState>).imageOverlays = [{
            id: 'overlay-1', name: 'SVG', imageData: 'data:image/svg+xml;base64,PHN2Zy8+',
            visible: true, opacity: 1, scale: 1, offsetX: 0, offsetY: 0, rotation: 0, mode: 'fixed',
        }];
        expect(() => parseProjectText(JSON.stringify(raw))).toThrow(/PNG, JPEG, WebP, or GIF/);
    });

    it('rejects prototype-pollution keys', () => {
        const text = JSON.stringify(project()).replace('"name":"Project"', '"__proto__":{"polluted":true},"name":"Project"');
        expect(() => parseProjectText(text)).toThrow(/property is not allowed/);
        expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    });

    it('migrates a valid legacy save and fills current harmless defaults', () => {
        const raw = project({ version: 3 });
        const plate = (raw.world as ReturnType<typeof createDefaultWorldState>).plates[0];
        const plateRecord = plate as unknown as Record<string, unknown>;
        delete plateRecord.motionSegments;
        delete plateRecord.geometryStages;
        plateRecord.motionKeyframes = [{
            time: 0,
            eulerPole: { position: [0, 90], rate: 0 },
            snapshotPolygons: plate.polygons,
            snapshotFeatures: [],
        }];
        delete (raw.world as Record<string, unknown>).labels;

        const loaded = parseProjectText(JSON.stringify(raw));

        expect(loaded.world.labels).toEqual([]);
        expect(loaded.world.plates[0].motionSegments).toHaveLength(1);
        expect(loaded.world.plates[0].geometryStages).toHaveLength(1);
    });

    it('accepts a fully populated current project and normalizes unsafe presentation values', () => {
        const raw = project({
            savedAt: '2026-01-01T00:00:00.000Z',
            viewport: { width: 800, height: 600, scale: 250, rotate: [0, 0, 0], translate: [400, 300] },
            cameraViews: [{ name: 'Home', scale: 250, rotate: [0, 0, 0], offset: [1, 2] }, { name: 'Bare', scale: 100, rotate: [1, 2, 3] }],
            activeTool: 'rm -rf',
            activeFeatureType: 'dragon',
        });
        const world = raw.world as Record<string, unknown>;
        const plate = (world.plates as Record<string, unknown>[])[0];
        plate.color = 'url(javascript:alert(1))';
        plate.description = 'A plate';
        plate.features = [{
            id: 'feature-1', type: 'mountain', position: [1, 1], rotation: 0, scale: 1, properties: [],
            originalPosition: [1, 1], polygon: [[0, 0], [1, 1]], name: 'Peak', description: 'Tall', fillColor: 'expression(evil)',
        }];
        plate.events = [{ id: 'event-1', time: 0 }];
        world.scenario = {
            id: 'scenario-1', title: 'Breakup', summary: 'Rifting', kind: 'reconstruction', duration: 100, startAge: 200,
            sources: [{ title: 'Paper', url: 'https://example.org/paper' }],
            chapters: [{ time: 0, title: 'Start', description: 'Begin' }, { time: 50, title: 'Middle', description: 'Later' }],
        };
        world.timeScale = 1;
        world.projection = 'robinson';
        world.globalOptions = {
            oceanicCrustColor: 'not-a-color',
            lineTypeDefaults: { divergent: { color: '#ff0000' }, generic: { color: 'bad', dash: [4, 2] } },
            ratePresets: [1, 2.5],
        };
        world.labels = [{ id: 'label-1', title: 'Pin', content: '', anchor: [1, 1], offset: [0, 0], color: 'nope' }];
        world.imageOverlays = [{ id: 'overlay-1', name: 'Map', imageData: 'data:image/png;base64,AAAA' }];
        world.imageOverlay = { imageData: 'data:image/gif;base64,R0lG' };
        world.riftAxes = [{
            id: 'axis-1', plateIdA: 'plate-1', plateIdB: 'plate-1', birthPolyline: [[0, 0], [0, 1]], birthTime: 0,
            state: 'active', isochrons: [{ time: 1, polyline: [[0, 0], [0, 1]] }],
        }];
        world.tripleJunctions = [{ id: 'junction-1', axisIds: ['axis-1'], birthTime: 0 }];
        world.mantlePlumes = [{ id: 'plume-1', position: [3, 3], radius: 2, strength: 1, spawnRate: 0.5 }];

        const loaded = parseProjectText(JSON.stringify(raw));

        expect(loaded.savedAt).toBe('2026-01-01T00:00:00.000Z');
        expect(loaded.viewport?.scale).toBe(250);
        expect(loaded.cameraViews).toHaveLength(2);
        expect(loaded.activeTool).toBeUndefined();
        expect(loaded.activeFeatureType).toBeUndefined();
        expect(loaded.world.plates[0].color).toBe('#4a9c6d');
        expect(loaded.world.plates[0].features[0].properties).toEqual({});
        expect(loaded.world.plates[0].features[0].fillColor).toBe('#888888');
        expect(loaded.world.globalOptions.oceanicCrustColor).toBe('#3b82f6');
        expect(loaded.world.globalOptions.lineTypeDefaults?.divergent).toEqual({ color: '#ff0000', dash: [] });
        expect(loaded.world.globalOptions.lineTypeDefaults?.generic).toEqual({ color: '#95A5A6', dash: [4, 2] });
        expect(loaded.world.labels[0].color).toBe('#f59e0b');
        expect(loaded.world.scenario?.chapters).toHaveLength(2);
        expect(loaded.world.mantlePlumes).toHaveLength(1);
    });

    it('keeps valid tools and fills omitted names, collections and plate defaults', () => {
        const raw = project({ name: '', activeTool: 'split', activeFeatureType: 'volcano' });
        const world = raw.world as Record<string, unknown>;
        delete world.globalOptions;
        for (const key of ['entityGroups', 'imageOverlays', 'riftAxes', 'tripleJunctions']) delete world[key];
        const plate = (world.plates as Record<string, unknown>[])[0];
        delete plate.initialPolygons;
        delete plate.initialFeatures;
        delete plate.events;
        delete plate.connectedRiftIds;

        const loaded = parseProjectText(JSON.stringify(raw), 'From disk');

        expect(loaded.name).toBe('From disk');
        expect(loaded.activeTool).toBe('split');
        expect(loaded.activeFeatureType).toBe('volcano');
        expect(loaded.world.plates[0].initialPolygons).toEqual(loaded.world.plates[0].polygons);
        expect(loaded.world.plates[0].events).toEqual([]);
        expect(loaded.world.plates[0].connectedRiftIds).toEqual([]);
        expect(loaded.world.entityGroups).toEqual([]);
        expect(loaded.world.globalOptions).toEqual(createDefaultWorldState().globalOptions);
    });

    // Rejection cases intentionally write malformed shapes into parsed JSON.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type LooseJson = Record<string, any>;
    type Mutation = (raw: LooseJson) => void;
    const plateOf = (raw: LooseJson) => raw.world.plates[0];
    const rejections: [string, Mutation, RegExp][] = [
        ['non-object project', raw => { Object.keys(raw).forEach(key => delete raw[key]); raw.world = 5; }, /project\.world: must be an object/],
        ['negative version', raw => { raw.version = -1; }, /non-negative integer/],
        ['fractional version', raw => { raw.version = 1.5; }, /non-negative integer/],
        ['missing world time', raw => { delete raw.world.currentTime; }, /currentTime: must be a finite number/],
        ['bad time scale', raw => { raw.world.timeScale = 'fast'; }, /timeScale: must be a finite number/],
        ['bad projection', raw => { raw.world.projection = 'azimuthal'; }, /not a supported projection/],
        ['array global options', raw => { raw.world.globalOptions = []; }, /globalOptions: must be an object/],
        ['negative dash', raw => { raw.world.globalOptions.lineTypeDefaults = { generic: { color: '#fff', dash: [-1] } }; }, /must not be negative/],
        ['non-array dash', raw => { raw.world.globalOptions.lineTypeDefaults = { generic: { color: '#fff', dash: 3 } }; }, /dash: must be an array/],
        ['bad rate preset', raw => { raw.world.globalOptions.ratePresets = ['x']; }, /ratePresets\[0\]: must be a finite number/],
        ['scenario kind', raw => { raw.world.scenario = scenario({ kind: 'fiction' }); }, /unsupported scenario kind/],
        ['scenario duration', raw => { raw.world.scenario = scenario({ duration: 0 }); }, /between 0 and 10000/],
        ['scenario source protocol', raw => { raw.world.scenario = scenario({ sources: [{ title: 'x', url: 'http://example.org' }] }); }, /must use HTTPS/],
        ['scenario chapter order', raw => { raw.world.scenario = scenario({ chapters: [{ time: 5, title: 'a', description: 'x' }, { time: 5, title: 'b', description: 'y' }] }); }, /chapters must be ordered/],
        ['scenario chapter range', raw => { raw.world.scenario = scenario({ chapters: [{ time: 200, title: 'a', description: 'x' }] }); }, /chapters must be ordered/],
        ['empty scenario title', raw => { raw.world.scenario = scenario({ title: '' }); }, /title: must not be empty/],
        ['duplicate plate id', raw => { raw.world.plates.push({ ...plateOf(raw) }); }, /plate IDs must be unique/],
        ['unsafe plate id', raw => { plateOf(raw).id = '../etc'; }, /unsupported characters/],
        ['non-text plate name', raw => { plateOf(raw).name = 42; }, /name: must be text/],
        ['bad death time', raw => { plateOf(raw).deathTime = 'never'; }, /deathTime: must be a finite number/],
        ['non-boolean visible', raw => { plateOf(raw).visible = 1; }, /visible: must be true or false/],
        ['non-boolean locked', raw => { plateOf(raw).locked = 'no'; }, /locked: must be true or false/],
        ['out-of-range longitude', raw => { plateOf(raw).center = [181, 0]; }, /longitude must be between/],
        ['out-of-range latitude', raw => { plateOf(raw).center = [0, -91]; }, /latitude must be between/],
        ['short coordinate', raw => { plateOf(raw).center = [1]; }, /must contain two numbers/],
        ['degenerate polygon', raw => { plateOf(raw).polygons[0].points = [[0, 0]]; }, /at least two coordinates/],
        ['polygon closed flag', raw => { plateOf(raw).polygons[0].closed = 'yes'; }, /closed: must be true or false/],
        ['bad feature rotation', raw => { plateOf(raw).features = [{ id: 'f', type: 'mountain', position: [0, 0], scale: 1 }]; }, /rotation: must be a finite number/],
        ['event without id', raw => { plateOf(raw).events = [{ time: 1 }]; }, /events\[0\]\.id: must be text/],
        ['empty motion', raw => { plateOf(raw).motionSegments = []; }, /motionSegments: must not be empty/],
        ['missing motion', raw => { delete plateOf(raw).motionSegments; }, /motionSegments: must be an array/],
        ['bad motion pole', raw => { plateOf(raw).motionSegments = [{ time: 0, eulerPole: { position: [0, 90] } }]; }, /eulerPole\.rate: must be a finite number/],
        ['empty stages', raw => { plateOf(raw).geometryStages = []; }, /geometryStages: must not be empty/],
        ['missing stages', raw => { delete plateOf(raw).geometryStages; }, /geometryStages: must be an array/],
        ['stage interpolation', raw => { plateOf(raw).geometryStages[0].interpolation = 'linear'; }, /unsupported interpolation/],
        ['label offset', raw => { raw.world.labels = [{ id: 'l', title: '', content: '', anchor: [0, 0], offset: [0] }]; }, /offset: must contain two numbers/],
        ['group name', raw => { raw.world.entityGroups = [{ id: 'g', name: '' }]; }, /name: must not be empty/],
        ['invalid base64', raw => { raw.world.imageOverlays = [{ id: 'o', imageData: 'data:image/png;base64,***' }]; }, /invalid base64/],
        ['legacy overlay', raw => { raw.world.imageOverlay = { imageData: 'javascript:alert(1)' }; }, /PNG, JPEG, WebP, or GIF/],
        ['axis polyline', raw => { raw.world.riftAxes = [{ id: 'a', plateIdA: 'p', plateIdB: 'q', birthPolyline: [[0, 100]], birthTime: 0, isochrons: [] }]; }, /latitude must be between/],
        ['isochron time', raw => { raw.world.riftAxes = [{ id: 'a', plateIdA: 'p', plateIdB: 'q', birthPolyline: [], birthTime: 0, isochrons: [{ polyline: [] }] }]; }, /isochrons\[0\]\.time/],
        ['junction axis id', raw => { raw.world.tripleJunctions = [{ id: 'j', axisIds: ['bad id'], birthTime: 0 }]; }, /axisIds\[0\]: contains unsupported characters/],
        ['plume radius', raw => { raw.world.mantlePlumes = [{ id: 'm', position: [0, 0], radius: 'big' }]; }, /radius: must be a finite number/],
        ['plume strength', raw => { raw.world.mantlePlumes = [{ id: 'm', position: [0, 0], strength: null }]; }, /strength: must be a finite number/],
        ['plume spawn rate', raw => { raw.world.mantlePlumes = [{ id: 'm', position: [0, 0], spawnRate: 'x' }]; }, /spawnRate: must be a finite number/],
        ['overlong project name', raw => { raw.name = 'x'.repeat(PROJECT_LIMITS.name + 1); }, /project\.name: is too long/],
        ['non-text saved time', raw => { raw.savedAt = 5; }, /savedAt: must be text/],
        ['viewport size', raw => { raw.viewport = { width: 'wide', height: 1, scale: 1, translate: [0, 0], rotate: [0, 0, 0] }; }, /viewport\.width: must be a finite number/],
        ['viewport rotation length', raw => { raw.viewport = { width: 1, height: 1, scale: 1, translate: [0, 0], rotate: [0, 0] }; }, /must have three values/],
        ['camera view rotation length', raw => { raw.cameraViews = [{ name: 'v', scale: 1, rotate: [0] }]; }, /cameraViews\[0\]\.rotate: must have three values/],
        ['camera view offset', raw => { raw.cameraViews = [{ name: 'v', scale: 1, rotate: [0, 0, 0], offset: 'left' }]; }, /offset: must be an array/],
        ['too deep', raw => {
            let node: Record<string, unknown> = {};
            raw.extra = node;
            for (let i = 0; i < PROJECT_LIMITS.nestingDepth + 1; i++) { const child = {}; node.child = child; node = child; }
        }, /nested too deeply/],
        ['oversized unknown text', raw => { raw.notes = 'x'.repeat(PROJECT_LIMITS.string + 1); }, /text value is too long/],
    ];

    function scenario(overrides: Record<string, unknown>) {
        return {
            id: 'scenario-1', title: 'Title', summary: 'Summary', kind: 'future', duration: 100, startAge: 0,
            sources: [], chapters: [], ...overrides,
        };
    }

    it.each(rejections)('rejects %s with a located error', (_name, mutate, message) => {
        const raw = JSON.parse(JSON.stringify(project()));
        mutate(raw);
        let error: unknown;
        try { parseProjectText(JSON.stringify(raw)); } catch (cause) { error = cause; }
        expect(error).toBeInstanceOf(ProjectFileError);
        expect((error as Error).message).toMatch(message);
    });

    it('accepts legacy plates without a motion model only for pre-v4 saves', () => {
        const raw = project({ version: 3 });
        const plate = (raw.world as ReturnType<typeof createDefaultWorldState>).plates[0] as unknown as Record<string, unknown>;
        delete plate.geometryStages;
        plate.motionKeyframes = [{ time: 0, eulerPole: { position: [0, 90], rate: 0 }, snapshotPolygons: plate.polygons, snapshotFeatures: [] }];
        expect(parseProjectText(JSON.stringify(raw)).world.plates[0].geometryStages.length).toBeGreaterThan(0);
    });

    it('rejects non-text input and invalid file sizes', () => {
        expect(() => parseProjectText(42 as unknown as string)).toThrow(/must be JSON text/);
        expect(() => parseProjectText('x'.repeat(PROJECT_LIMITS.jsonBytes + 1))).toThrow(/MB safety limit/);
        expect(() => assertProjectFileSize(-1)).toThrow(/size is invalid/);
        expect(() => assertProjectFileSize(Number.NaN)).toThrow(/size is invalid/);
        expect(() => assertProjectFileSize(1024)).not.toThrow();
    });

    it('uses actionable project errors', () => {
        expect(() => parseProjectText('{nope')).toThrow(ProjectFileError);
        expect(() => parseProjectText('{nope')).toThrow(/not valid JSON/);
    });
});
