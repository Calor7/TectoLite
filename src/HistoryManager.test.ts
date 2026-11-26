import { describe, it, expect } from 'vitest';
import { HistoryManager } from './HistoryManager';
import { AppState } from './types';

/** Minimal stand-in state; HistoryManager only clones and stores it. */
function makeState(marker: number): AppState {
    return {
        world: { plates: [], currentTime: marker },
        viewport: { scale: 250, rotate: [0, 0, 0] },
    } as unknown as AppState;
}

const timeOf = (s: AppState | null): number | undefined => s?.world.currentTime;

describe('HistoryManager', () => {
    it('starts with nothing to undo or redo', () => {
        const h = new HistoryManager();
        expect(h.canUndo()).toBe(false);
        expect(h.canRedo()).toBe(false);
        expect(h.undo(makeState(0))).toBeNull();
        expect(h.redo(makeState(0))).toBeNull();
    });

    it('undo returns the previously pushed state', () => {
        const h = new HistoryManager();
        h.push(makeState(1));
        const restored = h.undo(makeState(2));
        expect(timeOf(restored)).toBe(1);
        expect(h.canUndo()).toBe(false);
        expect(h.canRedo()).toBe(true);
    });

    it('redo returns the state that was current before undo', () => {
        const h = new HistoryManager();
        h.push(makeState(1));
        const afterUndo = h.undo(makeState(2));
        const afterRedo = h.redo(afterUndo!);
        expect(timeOf(afterRedo)).toBe(2);
        expect(h.canUndo()).toBe(true);
        expect(h.canRedo()).toBe(false);
    });

    it('pushing a new state clears the redo stack', () => {
        const h = new HistoryManager();
        h.push(makeState(1));
        h.undo(makeState(2));
        expect(h.canRedo()).toBe(true);
        h.push(makeState(3));
        expect(h.canRedo()).toBe(false);
    });

    it('isolates mutable owner objects from later mutation', () => {
        const h = new HistoryManager();
        const original = makeState(1);
        h.push(original);
        (original.world as { currentTime: number }).currentTime = 999;
        const restored = h.undo(makeState(2));
        expect(timeOf(restored)).toBe(1);
    });

    it('clones plate and motion metadata while sharing heavy geometry points', () => {
        const h = new HistoryManager();
        const points = [[0, 0], [1, 0], [1, 1]];
        const plate = {
            id: 'p1',
            name: 'Original',
            color: '#fff',
            motionSegments: [{ time: 0, eulerPole: { position: [0, 90], rate: 1 } }],
            geometryStages: [{ time: 0, polygons: [{ id: 'poly1', points, closed: true }], features: [] }],
            polygons: [{ id: 'poly1', points, closed: true }],
            features: [],
            center: [0, 0],
            birthTime: 0,
            deathTime: null,
            initialPolygons: [{ id: 'poly1', points, closed: true }],
            initialFeatures: [],
            connectedRiftIds: [],
            events: [],
            visible: true,
            locked: false
        };
        const base = makeState(1);
        const state = {
            ...base,
            world: {
                ...base.world,
                plates: [plate]
            }
        } as unknown as AppState;

        h.push(state);
        plate.name = 'Mutated';
        plate.motionSegments[0].eulerPole.rate = 9;
        const restored = h.undo(makeState(2))!;
        const restoredPlate = restored.world.plates[0] as any;

        expect(restoredPlate.name).toBe('Original');
        expect(restoredPlate.motionSegments[0].eulerPole.rate).toBe(1);
        expect(restoredPlate.polygons[0].points).toBe(points);
    });

    it('caps history at 50 entries, dropping the oldest', () => {
        const h = new HistoryManager();
        for (let i = 0; i < 55; i++) h.push(makeState(i));
        // Unwind everything: the oldest restorable state should be 5 (0..4 dropped)
        let last: AppState | null = makeState(999);
        let count = 0;
        while (h.canUndo()) {
            last = h.undo(last!);
            count++;
        }
        expect(count).toBe(50);
        expect(timeOf(last)).toBe(5);
    });

    it('snapshots every mutable owner of a fully populated world', () => {
        const h = new HistoryManager();
        const ring = [[0, 0], [1, 0], [1, 1]];
        const feature = () => ({ id: 'f', position: [1, 2], originalPosition: [3, 4], polygon: [[0, 0], [1, 1]] });
        const plate = {
            id: 'p', name: 'Plate', center: [5, 6],
            relativeEulerPole: { position: [10, 20], rate: 1 },
            motionSegments: [{ time: 0, eulerPole: { position: [0, 90], rate: 1 } }],
            geometryStages: [{ time: 0, polygons: [{ id: 'poly', points: ring }], features: [feature()] }],
            polygons: [{ id: 'poly', points: ring }],
            features: [feature()],
            initialPolygons: [{ id: 'poly', points: ring }],
            initialFeatures: [feature()],
            parentPlateIds: ['parent'],
            connectedRiftIds: ['rift'],
            events: [{ id: 'e', time: 3 }],
            flowlinesTrailCache: [[[0, 0], [1, 1]]],
        };
        const world = {
            currentTime: 7,
            scenario: { id: 's', chapters: [{ time: 0, title: 'Start' }] },
            plates: [plate],
            labels: [{ id: 'l', anchor: [1, 1], offset: [2, 2] }],
            entityGroups: [{ id: 'g', name: 'Group', opacity: 1 }],
            selectedFeatureIds: ['f'],
            globalOptions: { ratePresets: [1, 2], lineTypeDefaults: { divergent: { color: '#f00', dash: [4, 2] }, generic: { color: '#0f0' } } },
            riftAxes: [{ id: 'a', birthPolyline: [[0, 0], [0, 1]], isochrons: [{ time: 1, polyline: [[0, 0]] }, { time: 2 }] }],
            tripleJunctions: [{ id: 'j', axisIds: ['a'], axisJunctionAtStart: [true], junctionHistory: [{ time: 1, point: [0, 0] }] }],
            boundaries: [{ id: 'b', points: [[0, 0]], plateIds: ['p'], polygonTypes: ['x'] }],
            mantlePlumes: [{ id: 'm', position: [9, 9] }],
            imageOverlay: { id: 'o', opacity: 1 },
            imageOverlays: [{ id: 'o2', opacity: 1 }],
        };
        const state = { world, viewport: { scale: 1, rotate: [0, 0, 0], translate: [10, 20] } } as unknown as AppState;

        h.push(state);
        plate.center[0] = -1;
        plate.relativeEulerPole.position[0] = -1;
        plate.geometryStages[0].polygons.push({ id: 'extra', points: ring });
        plate.geometryStages[0].features[0].position[0] = -1;
        plate.features[0].originalPosition[0] = -1;
        plate.features[0].polygon.push([2, 2]);
        plate.initialFeatures[0].position[1] = -1;
        plate.parentPlateIds.push('other');
        plate.connectedRiftIds.push('other');
        plate.events[0].time = -1;
        plate.flowlinesTrailCache[0].push([2, 2]);
        world.scenario.chapters[0].title = 'Changed';
        world.labels[0].anchor[0] = -1;
        world.labels[0].offset[0] = -1;
        world.entityGroups[0].opacity = 0;
        world.selectedFeatureIds.push('g');
        world.globalOptions.ratePresets.push(3);
        world.globalOptions.lineTypeDefaults.divergent.dash.push(9);
        world.riftAxes[0].birthPolyline.push([5, 5]);
        world.riftAxes[0].isochrons[0].polyline!.push([5, 5]);
        world.tripleJunctions[0].axisIds.push('b');
        world.tripleJunctions[0].axisJunctionAtStart.push(false);
        world.tripleJunctions[0].junctionHistory[0].point[0] = -1;
        world.boundaries[0].points.push([1, 1]);
        world.boundaries[0].plateIds.push('q');
        world.boundaries[0].polygonTypes.push('y');
        world.mantlePlumes[0].position[0] = -1;
        world.imageOverlay.opacity = 0;
        world.imageOverlays[0].opacity = 0;
        (state.viewport.rotate as number[])[0] = 90;
        (state.viewport.translate as number[])[0] = 99;

        const restored = h.undo(makeState(8)) as unknown as { world: typeof world; viewport: { rotate: number[]; translate: number[] } };
        const saved = restored.world.plates[0];
        expect(saved.center).toEqual([5, 6]);
        expect(saved.relativeEulerPole.position).toEqual([10, 20]);
        expect(saved.geometryStages[0].polygons).toHaveLength(1);
        expect(saved.geometryStages[0].features[0].position).toEqual([1, 2]);
        expect(saved.features[0].originalPosition).toEqual([3, 4]);
        expect(saved.features[0].polygon).toHaveLength(2);
        expect(saved.initialFeatures[0].position).toEqual([1, 2]);
        expect(saved.parentPlateIds).toEqual(['parent']);
        expect(saved.connectedRiftIds).toEqual(['rift']);
        expect(saved.events[0].time).toBe(3);
        expect(saved.flowlinesTrailCache[0]).toHaveLength(2);
        expect(saved.polygons[0].points).toBe(ring);
        expect(restored.world.scenario.chapters[0].title).toBe('Start');
        expect(restored.world.labels[0]).toMatchObject({ anchor: [1, 1], offset: [2, 2] });
        expect(restored.world.entityGroups[0].opacity).toBe(1);
        expect(restored.world.selectedFeatureIds).toEqual(['f']);
        expect(restored.world.globalOptions.ratePresets).toEqual([1, 2]);
        expect(restored.world.globalOptions.lineTypeDefaults.divergent.dash).toEqual([4, 2]);
        expect(restored.world.globalOptions.lineTypeDefaults.generic).toEqual({ color: '#0f0', dash: [] });
        expect(restored.world.riftAxes[0].birthPolyline).toHaveLength(2);
        expect(restored.world.riftAxes[0].isochrons[0].polyline).toHaveLength(1);
        expect(restored.world.riftAxes[0].isochrons[1].polyline).toBeUndefined();
        expect(restored.world.tripleJunctions[0]).toMatchObject({ axisIds: ['a'], axisJunctionAtStart: [true] });
        expect(restored.world.tripleJunctions[0].junctionHistory[0].point).toEqual([0, 0]);
        expect(restored.world.boundaries[0]).toMatchObject({ points: [[0, 0]], plateIds: ['p'], polygonTypes: ['x'] });
        expect(restored.world.mantlePlumes[0].position).toEqual([9, 9]);
        expect(restored.world.imageOverlay.opacity).toBe(1);
        expect(restored.world.imageOverlays[0].opacity).toBe(1);
        expect(restored.viewport.rotate).toEqual([0, 0, 0]);
        expect(restored.viewport.translate).toEqual([10, 20]);
    });

    it('fills sparse legacy plates and worlds with empty owner collections', () => {
        const h = new HistoryManager();
        const state = {
            world: {
                currentTime: 0,
                plates: [{ id: 'sparse', relativeEulerPole: null, center: undefined, features: [{ id: 'f', position: undefined }] }],
                tripleJunctions: [{ id: 'j' }],
                boundaries: [{ id: 'b' }],
            },
            viewport: { scale: 1, rotate: undefined, translate: undefined },
        } as unknown as AppState;

        h.push(state);
        const restored = h.undo(makeState(1)) as unknown as {
            world: { plates: Record<string, unknown>[]; globalOptions: unknown } & Record<string, unknown>;
            viewport: Record<string, unknown>;
        };
        const saved = restored.world.plates[0];

        expect(saved).toMatchObject({
            relativeEulerPole: null, motionSegments: [], geometryStages: [], polygons: [], initialPolygons: [],
            initialFeatures: [], connectedRiftIds: [], events: [], parentPlateIds: undefined, flowlinesTrailCache: undefined,
        });
        expect((saved.features as unknown[])[0]).toMatchObject({ position: undefined, polygon: undefined });
        expect(restored.world).toMatchObject({
            scenario: undefined, labels: [], entityGroups: [], selectedFeatureIds: [], imageOverlays: [],
            riftAxes: undefined, mantlePlumes: undefined, imageOverlay: undefined,
            tripleJunctions: [{ id: 'j', axisIds: [], axisJunctionAtStart: [], junctionHistory: undefined }],
            boundaries: [{ id: 'b', points: undefined, plateIds: undefined, polygonTypes: undefined }],
        });
        expect(restored.world.globalOptions).toEqual({ ratePresets: undefined, lineTypeDefaults: undefined });
        expect(restored.viewport).toMatchObject({ rotate: undefined, translate: undefined });
    });

    it('clear empties both stacks', () => {
        const h = new HistoryManager();
        h.push(makeState(1));
        h.undo(makeState(2));
        h.clear();
        expect(h.canUndo()).toBe(false);
        expect(h.canRedo()).toBe(false);
    });
});
