import { afterEach, describe, expect, it, vi } from 'vitest';
import { SimulationEngine } from './SimulationEngine';
import { BoundarySystem } from './BoundarySystem';
import {
    createDefaultWorldState,
    type AppState,
    type Coordinate,
    type EdgeMeta,
    type Polygon,
    type RiftAxis,
    type TectonicPlate,
} from './types';

type PlateOverrides = Partial<TectonicPlate>;

function poly(id: string, points: Coordinate[], closed = true, edgeMeta?: EdgeMeta[]): Polygon {
    return { id, points, closed, ...(edgeMeta ? { edgeMeta } : {}) };
}

function plate(id: string, shape: Polygon, rate = 0, overrides: PlateOverrides = {}, pole: Coordinate = [0, 90]): TectonicPlate {
    return {
        id, name: id, color: '#4a9c6d', polygonType: 'continental_plate',
        birthTime: 0, deathTime: null, visible: true, locked: false,
        center: shape.points[0], polygons: [shape], initialPolygons: [shape],
        features: [], initialFeatures: [],
        motionSegments: [{ time: 0, eulerPole: { position: pole, rate } }],
        geometryStages: [{ time: 0, polygons: [shape], features: [] }],
        events: [], connectedRiftIds: [],
        ...overrides,
    };
}

function siblingEdge(edgeIndex: number, siblingPlateId: string, groupId: string, frozen = false, createdAt = 0): EdgeMeta {
    return {
        edgeIndex, type: 'rift', sourceId: groupId,
        siblings: [{
            id: `${groupId}-${siblingPlateId}-${edgeIndex}`, siblingPlateId,
            siblingPolyIndex: 0, siblingEdgeIndex: 0, groupId, frozen, createdAt,
        }],
    };
}

function makeState(plates: TectonicPlate[], options: Partial<AppState['world']['globalOptions']> = {}): AppState {
    const world = createDefaultWorldState();
    world.plates = plates;
    world.riftAxes = [];
    world.globalOptions.oceanCrustStrategy = 'off';
    world.globalOptions.oceanicGenerationInterval = 10;
    world.globalOptions.enableBoundaryVisualization = false;
    Object.assign(world.globalOptions, options);
    return {
        world, activeTool: 'select', activeFeatureType: 'mountain', drawMode: 'polygon',
        activeLineType: 'divergent', activePolygonType: 'generic',
        viewport: { width: 1200, height: 800, scale: 250, rotate: [0, 0, 0], translate: [600, 400] },
    };
}

function harness(initial: AppState) {
    let state = initial;
    const simulation = new SimulationEngine(() => state, updater => { state = updater(state); });
    return { simulation, state: () => state };
}

/** Drive real playback frames: one 1-second frame advances by `timeScale` Ma. */
function installFrames() {
    let now = 0;
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const raf = vi.fn((callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    const caf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    vi.stubGlobal('cancelAnimationFrame', caf);
    return {
        frames, raf, caf,
        step(ms = 1000) { now += ms; frames.shift()!(now); },
    };
}

/** Play from the current time forward by `deltas` Ma, one frame per delta. */
function play(h: ReturnType<typeof harness>, ...deltas: number[]) {
    const clock = installFrames();
    h.simulation.start();
    for (const delta of deltas) {
        h.state().world.timeScale = delta;
        clock.step();
    }
    h.simulation.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
}

const slabIds = (state: AppState) => state.world.plates.map(p => p.slabId).filter((id): id is string => !!id).sort();
const bySlab = (state: AppState, slabId: string) => state.world.plates.find(p => p.slabId === slabId)!;
const close = (a: Coordinate, b: Coordinate, eps = 1e-6) =>
    Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('SimulationEngine controls', () => {
    it('toggle starts and stops the animation loop and mirrors isPlaying', () => {
        const h = harness(makeState([plate('A', poly('a', [[0, 0], [5, 0], [5, 5]]))]));
        const clock = installFrames();

        h.simulation.toggle();
        expect(h.state().world.isPlaying).toBe(true);
        expect(clock.raf).toHaveBeenCalledTimes(1);

        // A second start while running is a no-op.
        h.simulation.start();
        expect(clock.raf).toHaveBeenCalledTimes(1);

        h.simulation.toggle();
        expect(h.state().world.isPlaying).toBe(false);
        expect(clock.caf).toHaveBeenCalledWith(1);

        // Stopping again without a pending frame does not cancel anything new.
        h.simulation.stop();
        expect(clock.caf).toHaveBeenCalledTimes(1);
    });

    it('ignores a queued frame after the engine was stopped', () => {
        const h = harness(makeState([plate('A', poly('a', [[0, 0], [5, 0], [5, 5]]))]));
        const clock = installFrames();
        h.simulation.start();
        h.simulation.stop();
        h.state().world.timeScale = 10;
        clock.step();
        expect(h.state().world.currentTime).toBe(0);
    });

    it('setTimeScale updates world.timeScale', () => {
        const h = harness(makeState([]));
        h.simulation.setTimeScale(7.5);
        expect(h.state().world.timeScale).toBe(7.5);
    });

    it('stops playback at the scenario duration in preference to the timeline max', () => {
        const initial = makeState([plate('A', poly('a', [[0, 0], [5, 0], [5, 5]]), 1)]);
        initial.world.scenario = { duration: 8 } as AppState['world']['scenario'];
        initial.world.globalOptions.timelineMaxTime = 100;
        initial.world.timeScale = 5;
        const h = harness(initial);
        const clock = installFrames();
        h.simulation.start();
        clock.step();
        expect(h.state().world.currentTime).toBe(5);
        clock.step();
        expect(h.state().world.currentTime).toBe(8);
        expect(h.state().world.isPlaying).toBe(false);
        expect(clock.frames).toHaveLength(0);
    });
});

describe('SimulationEngine.setTime', () => {
    it('leaves unborn, dead and locked plates untouched and moves live plates', () => {
        const shape = poly('s', [[0, 0], [5, 0], [5, 5], [0, 5]]);
        const unborn = plate('unborn', shape, 1, { birthTime: 50 });
        const dead = plate('dead', shape, 1, { deathTime: 5 });
        const locked = plate('locked', shape, 1, { locked: true });
        const live = plate('live', shape, 1);
        const h = harness(makeState([unborn, dead, locked, live]));

        h.simulation.setTime(10);
        const [u, d, l, v] = h.state().world.plates;
        expect(u.polygons).toBe(unborn.polygons);
        expect(d.polygons).toBe(dead.polygons);
        expect(l.polygons).toBe(locked.polygons);
        expect(v.polygons[0].points).not.toEqual(shape.points);
        // Rotation about the north pole keeps latitude and shifts longitude.
        expect(v.polygons[0].points[2][1]).toBeCloseTo(5, 6);
        expect(Math.abs(v.polygons[0].points[2][0] - 5)).toBeCloseTo(10, 4);
        expect(h.state().world.currentTime).toBe(10);
    });

    it('drops stale derived ocean plates and only detects boundaries when enabled', () => {
        const shape = poly('s', [[0, 0], [5, 0], [5, 5], [0, 5]]);
        const stale = plate('stale-ridge', shape, 0, { riftAxisId: 'r1' });
        const staleJunction = plate('stale-junction', shape, 0, { junctionId: 'j1' });
        const spy = vi.spyOn(BoundarySystem, 'detectBoundaries');

        const off = harness(makeState([plate('A', shape), stale, staleJunction]));
        off.simulation.setTime(3);
        expect(off.state().world.plates.map(p => p.id)).toEqual(['A']);
        expect(off.state().world.boundaries).toEqual([]);
        expect(spy).not.toHaveBeenCalled();

        const on = harness(makeState([plate('A', shape), plate('B', poly('b', [[5, 0], [10, 0], [10, 5], [5, 5]]))], {
            enableBoundaryVisualization: true,
        }));
        on.simulation.setTime(3);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0][0].map(p => p.id)).toEqual(['A', 'B']);
        expect(spy.mock.calls[0][1]).toBe(3);
    });

    it('excludes ridge axis and transform segments from boundary detection during playback', () => {
        const A = plate('A', poly('a', [[-10, -10], [0, -10], [0, 10], [-10, 10]]), -0.2);
        const B = plate('B', poly('b', [[0, -10], [10, -10], [10, 10], [0, 10]]), 0.2);
        const initial = makeState([A, B], { oceanCrustStrategy: 'continuous', enableBoundaryVisualization: true, oceanicGenerationInterval: 5 });
        initial.world.riftAxes = [{
            id: 'ridge', groupId: 'split', plateIdA: 'A', plateIdB: 'B',
            birthPolyline: [[0, -10], [0, 10]], birthTime: 0, state: 'active', isochrons: [],
        } as RiftAxis];
        const h = harness(initial);
        const spy = vi.spyOn(BoundarySystem, 'detectBoundaries');
        play(h, 12);
        const passed = spy.mock.calls.at(-1)![0];
        expect(h.state().world.plates.some(p => p.midOceanRidge?.kind === 'axis')).toBe(true);
        expect(passed.some(p => p.midOceanRidge?.kind === 'axis' || p.midOceanRidge?.kind === 'transform')).toBe(false);
    });
});

describe('derivation cache', () => {
    it('hits on repeated times and supports targeted and full invalidation', () => {
        const shape = poly('s', [[0, 0], [5, 0], [5, 5], [0, 5]]);
        const h = harness(makeState([plate('A', shape, 1), plate('B', shape, -1)]));

        h.simulation.setTime(10);
        expect(h.simulation.getDerivationCacheStats()).toEqual({ hits: 0, misses: 2, size: 2 });
        const first = h.state().world.plates.map(p => p.polygons[0].points);

        h.simulation.setTime(10);
        expect(h.simulation.getDerivationCacheStats()).toEqual({ hits: 2, misses: 2, size: 2 });
        expect(h.state().world.plates.map(p => p.polygons[0].points)).toEqual(first);

        h.simulation.invalidateDerivationCache('A');
        expect(h.simulation.getDerivationCacheStats().size).toBe(1);
        h.simulation.setTime(10);
        expect(h.simulation.getDerivationCacheStats()).toEqual({ hits: 3, misses: 3, size: 2 });

        h.simulation.invalidateDerivationCache();
        expect(h.simulation.getDerivationCacheStats().size).toBe(0);
    });

    it('evicts the least recently used entry beyond 1000 entries', () => {
        const h = harness(makeState([plate('A', poly('s', [[0, 0], [5, 0], [5, 5]]), 1)]));
        for (let t = 0; t <= 1000; t++) h.simulation.setTime(t);
        expect(h.simulation.getDerivationCacheStats().size).toBe(1000);
        // Time 0 was the oldest entry and is gone; time 1000 is still cached.
        h.simulation.setTime(1000);
        expect(h.simulation.getDerivationCacheStats().hits).toBe(1);
        h.simulation.setTime(0);
        expect(h.simulation.getDerivationCacheStats().misses).toBe(1002);
    });
});

describe('flowlines', () => {
    it('traces each initial vertex forward in 5 Ma steps and appends the exact current time', () => {
        const shape = poly('s', [[0, 0], [5, 0], [5, 5], [0, 5]]);
        const tracked = plate('A', shape, 1, { showFlowlines: true, flowlinesDuration: 20 });
        const plain = plate('B', shape, 1, { flowlinesTrailCache: [[[1, 1]]] });
        const h = harness(makeState([tracked, plain]));

        h.simulation.setTime(23);
        const [a, b] = h.state().world.plates;
        expect(b.flowlinesTrailCache).toBeUndefined();
        expect(a.flowlinesTrailCache).toHaveLength(4);
        for (const [i, trail] of a.flowlinesTrailCache!.entries()) {
            // t = 3, 8, 13, 18, 23 plus the explicit currentTime sample.
            expect(trail).toHaveLength(6);
            expect(trail[0][1]).toBeCloseTo(shape.points[i][1], 6);
            expect(trail[0][0]).toBeCloseTo(shape.points[i][0] + 3, 4);
            expect(trail[5]).toEqual(trail[4]);
            // The trail ends where the plate vertex currently is.
            expect(close(trail[5], a.polygons[0].points[i], 1e-6)).toBe(true);
        }
    });

    it('uses polygons when no initial polygons exist and adds divergent feature paths', () => {
        const shape = poly('s', [[0, 0], [5, 0], [5, 5]], false);
        const line = plate('L', shape, 0, {
            birthTime: 10, showFlowlines: true, lineType: 'divergent', type: 'rift',
            initialPolygons: undefined,
            initialFeatures: [
                { id: 'f1', type: 'seafloor', position: [1, 1], rotation: 0, scale: 1, properties: { path: [[2, 2], [3, 3]] } },
                { id: 'f2', type: 'seafloor', position: [1, 1], rotation: 0, scale: 1, properties: {} },
            ],
        });
        const h = harness(makeState([line]));
        h.simulation.setTime(20);
        const trails = h.state().world.plates[0].flowlinesTrailCache!;
        // 3 polygon vertices + 2 path vertices; start clamps to birthTime (10, 15, 20).
        expect(trails).toHaveLength(5);
        expect(trails.every(t => t.length === 3)).toBe(true);
        expect(trails[3][0]).toEqual([2, 2]);
        expect(trails[0][0]).toEqual([0, 0]);
    });
});

describe('legacy rift-based banded crust', () => {
    function riftWorld(plateOverrides: PlateOverrides = {}, riftOverrides: PlateOverrides = {}) {
        const rift = plate('R', poly('axis', [[0, -4], [0, 4]], false), 0, { type: 'rift', ...riftOverrides });
        const A = plate('A', poly('a', [[-10, -4], [0, -4], [0, 4], [-10, 4]]), -0.2, {
            connectedRiftIds: ['R'], zIndex: 3, ...plateOverrides,
        });
        return makeState([rift, A], { oceanCrustStrategy: 'banded', oceanicCrustColor: '#123456' });
    }

    it('backfills permanent strips each interval and a growing strip to the live axis', () => {
        const h = harness(riftWorld());
        play(h, 25);

        expect(h.state().world.currentTime).toBe(25);
        expect(slabIds(h.state())).toEqual(['A_R_growing', 'A_strip_10', 'A_strip_20']);

        const s10 = bySlab(h.state(), 'A_strip_10');
        const s20 = bySlab(h.state(), 'A_strip_20');
        const grow = bySlab(h.state(), 'A_R_growing');
        for (const strip of [s10, s20, grow]) {
            expect(strip.type).toBe('oceanic');
            expect(strip.linkedToPlateId).toBe('A');
            expect(strip.connectedRiftIds).toEqual(['R']);
            expect(strip.zIndex).toBe(2);
            const ring = strip.polygons[0].points;
            expect(ring[0]).toEqual(ring.at(-1));
        }
        expect(s10.color).toBe('#123456');
        expect(grow.color).toBe('#60a5fa');
        expect(s10.birthTime).toBe(10);
        expect(grow.birthTime).toBe(25);
        expect(s10.features[0].properties).toEqual({ kind: 'isochron', age: 10 });
        expect(grow.features).toEqual([]);

        // The 20 Ma strip is stitched to the young edge of the 10 Ma strip.
        const youngOf10 = s10.polygons[0].riftEdgeIndices!.map(i => s10.polygons[0].points[i]);
        const ring20 = s20.polygons[0].points;
        const oldOf20 = ring20.slice(youngOf10.length, ring20.length - 1).reverse();
        expect(oldOf20).toEqual(youngOf10);

        // The growing strip's young edge sits on the (stationary) rift axis.
        const growYoung = grow.polygons[0].riftEdgeIndices!.map(i => grow.polygons[0].points[i]);
        // 2 degree interpolation of an 8 degree axis (float rounding may add one step).
        expect(growYoung.length).toBeGreaterThanOrEqual(5);
        expect(growYoung.every(p => Math.abs(p[0]) < 1e-9)).toBe(true);
        expect(growYoung[0][1]).toBeCloseTo(-4, 9);
        expect(growYoung.at(-1)![1]).toBeCloseTo(4, 9);
    });

    it('regenerates only the growing strip on later frames without duplicating permanent strips', () => {
        const h = harness(riftWorld());
        play(h, 15, 3);
        expect(h.state().world.currentTime).toBe(18);
        expect(slabIds(h.state())).toEqual(['A_R_growing', 'A_strip_10']);
        expect(bySlab(h.state(), 'A_R_growing').birthTime).toBe(18);
    });

    it('projects the first strip from the axis when the previous strip has no rift edge metadata', () => {
        const h = harness(riftWorld());
        play(h, 15);
        const s10 = bySlab(h.state(), 'A_strip_10');
        s10.polygons = [{ ...s10.polygons[0], riftEdgeIndices: [] }];
        play(h, 10);
        expect(slabIds(h.state())).toEqual(['A_R_growing', 'A_strip_10', 'A_strip_20']);
    });

    it.each([
        ['generation disabled', { riftGenerationMode: 'never' as const }, {}],
        ['dead puller', { deathTime: 5 }, {}],
        ['unborn rift', {}, { birthTime: 30 }],
        ['degenerate axis', {}, (() => {
            const dot = poly('axis', [[0, 0]], false);
            return { polygons: [dot], initialPolygons: [dot], geometryStages: [{ time: 0, polygons: [dot], features: [] }] };
        })()],
    ])('creates no crust for a %s', (_label, plateOverrides, riftOverrides) => {
        const h = harness(riftWorld(plateOverrides, riftOverrides));
        play(h, 25);
        expect(slabIds(h.state())).toEqual([]);
    });

    it('accepts the deprecated single connectedRiftId link and skips sibling-system plates', () => {
        const legacy = harness(riftWorld({ connectedRiftIds: [], connectedRiftId: 'R' }));
        play(legacy, 12);
        expect(slabIds(legacy.state())).toEqual(['A_R_growing', 'A_strip_10']);

        const sibling = harness(riftWorld({ siblingSystem: true }));
        play(sibling, 12);
        expect(slabIds(sibling.state())).toEqual([]);
    });

    it('does not generate legacy crust when the strategy is continuous or off', () => {
        for (const strategy of ['off', 'continuous'] as const) {
            const state = riftWorld();
            state.world.globalOptions.oceanCrustStrategy = strategy;
            const h = harness(state);
            play(h, 25);
            expect(slabIds(h.state())).toEqual([]);
        }
    });
});

describe('sibling-system banded crust', () => {
    // P (west) and Q (east) share the x=0 edge; P edge 1 runs [0,-4]->[0,4], Q edge 3 runs [0,4]->[0,-4].
    function siblingWorld(opts: { frozen?: boolean; qDeath?: number | null; axes?: RiftAxis[] } = {}) {
        const P = plate('P', poly('p', [[-10, -4], [0, -4], [0, 4], [-10, 4]], true, [
            siblingEdge(1, 'Q', 'g1', opts.frozen),
        ]), -0.2, { siblingSystem: true, zIndex: 5 });
        const Q = plate('Q', poly('q', [[0, -4], [10, -4], [10, 4], [0, 4]], true, [
            siblingEdge(3, 'P', 'g1', opts.frozen),
        ]), 0.2, { siblingSystem: true, deathTime: opts.qDeath ?? null });
        const state = makeState([P, Q], { oceanCrustStrategy: 'banded' });
        state.world.riftAxes = opts.axes ?? [];
        return state;
    }

    it('emits paired permanent strips per interval and paired growing strips', () => {
        const h = harness(siblingWorld());
        play(h, 25);
        expect(slabIds(h.state())).toEqual([
            'P_g1_growing', 'P_g1_strip_10', 'P_g1_strip_20',
            'Q_g1_growing', 'Q_g1_strip_10', 'Q_g1_strip_20',
        ]);
        const pStrip = bySlab(h.state(), 'P_g1_strip_10');
        const qStrip = bySlab(h.state(), 'Q_g1_strip_10');
        expect(pStrip.linkedToPlateId).toBe('P');
        expect(qStrip.linkedToPlateId).toBe('Q');
        expect(pStrip.siblingSystem).toBe(true);
        expect(pStrip.zIndex).toBe(4);
        expect(qStrip.zIndex).toBe(-1);

        // Symmetric spreading: the live midline stays on the original boundary (lon 0),
        // and P's growing strip spans from that midline back to P's current rift edge.
        const grow = bySlab(h.state(), 'P_g1_growing').polygons[0].points;
        expect(grow[0]).toEqual(grow.at(-1));
        const lons = grow.map(p => p[0]);
        expect(Math.max(...lons)).toBeCloseTo(0, 6);
        expect(Math.min(...lons)).toBeLessThan(-0.5);
        expect(lons.every(l => l <= 1e-6)).toBe(true);
        const qLons = bySlab(h.state(), 'Q_g1_growing').polygons[0].points.map(p => p[0]);
        expect(qLons.every(l => l >= -1e-6)).toBe(true);
    });

    it('does not duplicate strips across frames', () => {
        const h = harness(siblingWorld());
        play(h, 12, 3, 10);
        expect(h.state().world.currentTime).toBe(25);
        expect(slabIds(h.state())).toEqual([
            'P_g1_growing', 'P_g1_strip_10', 'P_g1_strip_20',
            'Q_g1_growing', 'Q_g1_strip_10', 'Q_g1_strip_20',
        ]);
    });

    it.each([
        ['frozen siblings', { frozen: true }],
        ['a dead sibling plate', { qDeath: 5 }],
        ['a live rift axis owning the group', {
            axes: [{ id: 'ax', groupId: 'g1', plateIdA: 'P', plateIdB: 'Q', birthPolyline: [], birthTime: 0, state: 'active', isochrons: [] } as RiftAxis],
        }],
    ])('creates no sibling crust for %s', (_label, opts) => {
        const h = harness(siblingWorld(opts));
        play(h, 25);
        expect(slabIds(h.state())).toEqual([]);
    });

    it('still generates sibling crust when the matching rift axis is dead', () => {
        const h = harness(siblingWorld({
            axes: [{ id: 'ax', groupId: 'g1', plateIdA: 'P', plateIdB: 'Q', birthPolyline: [], birthTime: 0, state: 'dead', isochrons: [] } as RiftAxis],
        }));
        play(h, 12);
        expect(slabIds(h.state())).toEqual(['P_g1_growing', 'P_g1_strip_10', 'Q_g1_growing', 'Q_g1_strip_10']);
    });

    it('skips groups whose sibling plate has no matching edges', () => {
        const state = siblingWorld();
        state.world.plates[1].polygons = [poly('q', state.world.plates[1].polygons[0].points)];
        state.world.plates[1].initialPolygons = state.world.plates[1].polygons;
        state.world.plates[1].geometryStages = [{ time: 0, polygons: state.world.plates[1].polygons, features: [] }];
        const h = harness(state);
        play(h, 25);
        expect(slabIds(h.state())).toEqual([]);
    });
});

describe('sibling junction fills', () => {
    // C is the corner plate with two rift arms meeting at [0,0]:
    //   g1 with the west plate along C's west edge (edge 3: [0,10]->[0,0])
    //   g2 with the south plate along C's south edge (edge 0: [0,0]->[10,0])
    // Sibling pairs are processed from the plate with the smaller id, so the
    // neighbour ids decide whether C is the "p" or the "q" side of each arm.
    function junctionWorld(westId = 'X', southId = 'Y') {
        const west = plate(westId, poly('w', [[-10, 0], [0, 0], [0, 10], [-10, 10]], true, [siblingEdge(1, 'C', 'g1')]), -0.3,
            { siblingSystem: true });
        const south = plate(southId, poly('s', [[0, -10], [10, -10], [10, 0], [0, 0]], true, [siblingEdge(2, 'C', 'g2')]), 0.3,
            { siblingSystem: true }, [90, 0]);
        const C = plate('C', poly('c', [[0, 0], [10, 0], [10, 10], [0, 10]], true, [
            siblingEdge(0, southId, 'g2'), siblingEdge(3, westId, 'g1'),
        ]), 0, { siblingSystem: true, zIndex: 7 });
        return makeState([west, south, C], { oceanCrustStrategy: 'banded' });
    }

    const sameCycle = (a: Coordinate[], b: Coordinate[]) => [b, [...b].reverse()].some(cand =>
        cand.some((_, shift) => a.every((pt, i) => close(pt, cand[(i + shift) % cand.length]))));

    const junctionIds = (state: AppState) => slabIds(state).filter(id => id.includes('_junction_'));

    it('builds a triangular first band, quad later bands and a growing fill at the shared corner', () => {
        const h = harness(junctionWorld());
        play(h, 25);
        // Only C is a corner of two different rift groups.
        expect(junctionIds(h.state())).toEqual(['C_junction_g1_g2_10', 'C_junction_g1_g2_20', 'C_junction_g1_g2_growing']);

        const first = bySlab(h.state(), 'C_junction_g1_g2_10');
        const second = bySlab(h.state(), 'C_junction_g1_g2_20');
        const grow = bySlab(h.state(), 'C_junction_g1_g2_growing');
        expect(first.polygons[0].points).toHaveLength(4);
        expect(second.polygons[0].points).toHaveLength(5);
        expect(grow.polygons[0].points).toHaveLength(5);
        for (const fill of [first, second, grow]) {
            expect(fill.linkedToPlateId).toBe('C');
            expect(fill.zIndex).toBe(6);
            const ring = fill.polygons[0].points;
            expect(ring[0]).toEqual(ring.at(-1));
            // The fill hugs the junction: neighbours moved at most 7.5 degrees, midlines half that.
            expect(ring.every(([lon, lat]) => Math.abs(lon) <= 4 && Math.abs(lat) <= 4)).toBe(true);
        }
        // C is stationary, so the first band's apex is the junction vertex itself.
        expect(first.polygons[0].points[0][0]).toBeCloseTo(0, 6);
        expect(first.polygons[0].points[0][1]).toBeCloseTo(0, 6);
        expect(grow.birthTime).toBe(25);
        // Consecutive bands share an edge: band 20 starts where band 10 ended.
        expect(close(second.polygons[0].points[0], first.polygons[0].points[1])).toBe(true);
        expect(close(grow.polygons[0].points[0], second.polygons[0].points[1])).toBe(true);
    });

    it('uses a triangle growing fill before the first permanent band exists', () => {
        const h = harness(junctionWorld());
        play(h, 6);
        expect(junctionIds(h.state())).toEqual(['C_junction_g1_g2_growing']);
        const ring = bySlab(h.state(), 'C_junction_g1_g2_growing').polygons[0].points;
        expect(ring).toHaveLength(4);
        expect(ring[0][0]).toBeCloseTo(0, 6);
        expect(ring[0][1]).toBeCloseTo(0, 6);
    });

    it('continues junction bands from existing permanent fills on later frames', () => {
        const h = harness(junctionWorld());
        play(h, 12, 10);
        expect(junctionIds(h.state())).toEqual(['C_junction_g1_g2_10', 'C_junction_g1_g2_20', 'C_junction_g1_g2_growing']);
        expect(bySlab(h.state(), 'C_junction_g1_g2_20').polygons[0].points).toHaveLength(5);
    });

    // Regression: when the corner plate was the larger-id ("q") side of an arm, the fill used the
    // other plate's edge, motion and midline orientation and spanned the far ends of the rift arms.
    it.each([
        ['both arms', 'A', 'B'],
        ['the west arm only', 'A', 'Y'],
        ['the south arm only', 'X', 'B'],
    ])('anchors the fills at the junction when the corner plate is the larger id on %s', (_label, westId, southId) => {
        const expected = harness(junctionWorld());
        const h = harness(junctionWorld(westId, southId));
        play(expected, 25);
        play(h, 25);
        expect(junctionIds(h.state())).toEqual(['C_junction_g1_g2_10', 'C_junction_g1_g2_20', 'C_junction_g1_g2_growing']);

        const first = bySlab(h.state(), 'C_junction_g1_g2_10').polygons[0].points;
        expect(first[0][0]).toBeCloseTo(0, 6);
        expect(first[0][1]).toBeCloseTo(0, 6);
        for (const id of junctionIds(h.state())) {
            const ring = bySlab(h.state(), id).polygons[0].points;
            const ref = bySlab(expected.state(), id).polygons[0].points;
            // Same fill as when C is the smaller id on both arms.
            // Same fill as when C is the smaller id on both arms. Arm order follows plate order,
            // so the ring may start elsewhere or wind the other way (renderers normalise winding).
            expect(ring).toHaveLength(ref.length);
            expect(ring[0]).toEqual(ring.at(-1));
            expect(sameCycle(ring.slice(0, -1), ref.slice(0, -1))).toBe(true);
        }
    });
});
