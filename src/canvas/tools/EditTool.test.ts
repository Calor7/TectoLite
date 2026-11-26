import { describe, expect, it, vi } from 'vitest';
import { AppState, Coordinate, TectonicPlate } from '../../types';
import { ProjectionManager } from '../ProjectionManager';
import { EditTool } from './EditTool';
import { distance } from '../../utils/sphericalMath';

function createTool(plate: TectonicPlate, polyIndex: number, vertexIndex: number) {
    const state = {
        activeTool: 'edit',
        world: { plates: [plate], selectedPlateId: plate.id }
    } as unknown as AppState;
    const onUpdate = vi.fn();
    const tool = new EditTool(
        { project: (coordinate: Coordinate) => coordinate } as unknown as ProjectionManager,
        () => state,
        onUpdate,
        vi.fn(),
        () => ({ type: 'vertex', data: { plateId: plate.id, polyIndex, vertexIndex } }),
        vi.fn()
    );
    tool.onMouseMove(
        { shiftKey: false, ctrlKey: false, metaKey: false } as MouseEvent,
        [0, 0],
        { x: 0, y: 0 }
    );
    return { tool, onUpdate };
}

function polygon(id: string, points: Coordinate[]) {
    return { id, closed: true, points };
}

function plateWith(polygons: ReturnType<typeof polygon>[]): TectonicPlate {
    return { id: 'plate-1', polygons } as unknown as TectonicPlate;
}

describe('EditTool vertex deletion', () => {
    it('automatically removes a three-vertex component from a multi-polygon plate', () => {
        const plate = plateWith([
            polygon('large', [[0, 0], [10, 0], [10, 10], [0, 10]]),
            polygon('small', [[20, 20], [21, 20], [20, 21]])
        ]);
        const { tool, onUpdate } = createTool(plate, 1, 2);

        tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });

        expect(tool.getTempPolygons()?.polygons.map(poly => poly.id)).toEqual(['large']);
        expect(tool.getHoveredVertex()).toBeNull();
        expect(onUpdate).toHaveBeenCalledWith(true);
        expect(plate.polygons).toHaveLength(2);
    });

    it('protects the plate\'s only polygon at three vertices', () => {
        const plate = plateWith([
            polygon('only', [[0, 0], [10, 0], [0, 10]])
        ]);
        const { tool, onUpdate } = createTool(plate, 0, 2);

        tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });

        expect(tool.getTempPolygons()).toBeNull();
        expect(onUpdate).not.toHaveBeenCalled();
        expect(plate.polygons).toHaveLength(1);
    });

    it('clears a stale last-vertex hover after a normal deletion', () => {
        const plate = plateWith([
            polygon('only', [[0, 0], [10, 0], [10, 10], [0, 10]])
        ]);
        const { tool } = createTool(plate, 0, 3);

        tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });

        expect(tool.getTempPolygons()?.polygons[0].points).toHaveLength(3);
        expect(tool.getHoveredVertex()).toBeNull();
        expect(plate.polygons[0].points).toHaveLength(4);
    });
});

type Nearest = { type: 'vertex' | 'edge'; data: unknown } | null;

// Screen = 10px per degree: [lon, lat] -> (lon*10, lat*10).
function harness(plate: TectonicPlate, options: { selected?: string | null; activeTool?: string } = {}) {
    const state = {
        activeTool: options.activeTool ?? 'edit',
        world: { plates: [plate], selectedPlateId: options.selected === undefined ? plate.id : options.selected }
    } as unknown as AppState;
    let nearest: Nearest = null;
    const onUpdate = vi.fn();
    const onApply = vi.fn();
    const onHoverChange = vi.fn();
    const project = vi.fn((c: Coordinate) => (c[0] > 170 ? null : [c[0] * 10, c[1] * 10] as [number, number]));
    const tool = new EditTool(
        { project } as unknown as ProjectionManager,
        () => state, onUpdate, onApply, () => nearest, onHoverChange
    );
    const move = (geo: Coordinate | null, mods: Partial<MouseEvent> = {}) =>
        tool.onMouseMove({ shiftKey: false, ctrlKey: false, metaKey: false, ...mods } as MouseEvent, geo,
            geo ? { x: geo[0] * 10, y: geo[1] * 10 } : { x: 0, y: 0 });
    const down = (geo: Coordinate | null, mods: Partial<MouseEvent> = {}, screen?: { x: number; y: number }) =>
        tool.onMouseDown({ button: 0, shiftKey: false, ctrlKey: false, metaKey: false, ...mods } as MouseEvent, geo,
            screen ?? (geo ? { x: geo[0] * 10, y: geo[1] * 10 } : { x: 0, y: 0 }));
    const hover = (value: Nearest) => { nearest = value; move([50, 50]); };
    return { tool, state, onUpdate, onApply, onHoverChange, project, move, down, hover };
}

function square(): TectonicPlate {
    return {
        id: 'plate-1', center: [5, 5],
        polygons: [polygon('sq', [[0, 0], [10, 0], [10, 10], [0, 10]])]
    } as unknown as TectonicPlate;
}

function mockCtx() {
    const fills: string[] = [];
    const ctx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1,
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), stroke: vi.fn(),
        fill() { fills.push(ctx.fillStyle); },
    };
    return { ctx, fills, c2d: ctx as unknown as CanvasRenderingContext2D };
}

describe('EditTool hover and vertex dragging', () => {
    it('tracks hovered vertices and edges, and suppresses them while a plate modifier is held', () => {
        const h = harness(square());
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 1 } });
        expect(h.tool.getHoveredVertex()).toEqual({ plateId: 'plate-1', polyIndex: 0, vertexIndex: 1 });
        expect(h.tool.getHoveredEdge()).toBeNull();
        h.hover({ type: 'edge', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0, pointOnEdge: [5, 0] } });
        expect(h.tool.getHoveredVertex()).toBeNull();
        expect(h.tool.getHoveredEdge()?.pointOnEdge).toEqual([5, 0]);
        expect(h.onHoverChange).toHaveBeenCalledTimes(2);

        h.move([1, 1], { shiftKey: true });
        expect(h.tool.getHoveredEdge()).toBeNull();
        expect(h.onHoverChange).toHaveBeenCalledTimes(3);
        h.move([1, 1], { ctrlKey: true });
        expect(h.onHoverChange).toHaveBeenCalledTimes(3); // nothing to clear
        expect(h.tool.getSnapState()).toEqual({ enabled: false, mouseScreen: { x: 10, y: 10 }, mouseGeo: [1, 1] });
    });

    it('drags a hovered vertex in a temporary copy, snapping to nearby candidates', () => {
        const plate = square();
        const h = harness(plate);
        h.tool.snappingEnabled = true;
        h.tool.setSnapCandidateProvider(() => [[200, 0], [20, 20], [21, 20]]);
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 2 } });
        h.down([10, 10]);
        h.move([20.5, 20.5]); // 7px from (200,200): snaps
        expect(h.tool.getTempPolygons()?.polygons[0].points[2]).toEqual([20, 20]);
        h.move([30, 30]); // nothing within 12px
        expect(h.tool.getTempPolygons()?.polygons[0].points[2]).toEqual([30, 30]);
        expect(h.onUpdate).toHaveBeenLastCalledWith(true);
        expect(plate.polygons[0].points[2]).toEqual([10, 10]);

        h.tool.onMouseUp({} as MouseEvent, null, { x: 0, y: 0 });
        h.move(null);
        expect(h.tool.getTempPolygons()?.polygons[0].points[2]).toEqual([30, 30]);
    });

    it('inserts a vertex when dragging from a hovered edge', () => {
        const plate = square();
        const h = harness(plate);
        h.hover({ type: 'edge', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0, pointOnEdge: [5, 0] } });
        h.down([5, 0]);
        expect(h.tool.getTempPolygons()?.polygons[0].points).toEqual([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]]);
        h.move([5, -3]);
        expect(h.tool.getTempPolygons()?.polygons[0].points[1]).toEqual([5, -3]);
    });

    it('ignores clicks without geo, non-primary buttons and edges on missing plates', () => {
        const h = harness(square());
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.down(null);
        h.tool.onMouseDown({ button: 1 } as MouseEvent, [0, 0], { x: 0, y: 0 });
        h.move([3, 3]);
        expect(h.tool.getTempPolygons()).toBeNull();

        h.hover({ type: 'edge', data: { plateId: 'ghost', polyIndex: 0, vertexIndex: 0, pointOnEdge: [5, 0] } });
        h.down([5, 0]);
        h.move([6, 6]);
        expect(h.tool.getTempPolygons()).toBeNull();
        expect(h.onUpdate).not.toHaveBeenCalled();
    });

    it('stops a drag when its plate disappears mid-drag', () => {
        const h = harness(square());
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.down([0, 0]);
        h.state.world.plates = [];
        h.move([3, 3]);
        expect(h.onUpdate).not.toHaveBeenCalled();
    });
});

describe('EditTool whole-plate transforms', () => {
    it('moves the whole plate only after a 5px drag threshold', () => {
        const plate = square();
        const h = harness(plate);
        h.down([5, 0], { shiftKey: true }, { x: 50, y: 0 });
        h.move([5.2, 0.2]); // 2.8px: below threshold
        expect(h.tool.getTempPolygons()?.polygons[0].points).toEqual(plate.polygons[0].points);
        h.move([15, 0], { shiftKey: true });
        const moved = h.tool.getTempPolygons()!.polygons[0].points as Coordinate[];
        expect(moved[0][0]).toBeCloseTo(10, 5);
        expect(moved[0][1]).toBeCloseTo(0, 5);
        // a second move with no angular change leaves the shape alone
        h.move([15, 0], { shiftKey: true });
        expect((h.tool.getTempPolygons()!.polygons[0].points as Coordinate[])[0][0]).toBeCloseTo(10, 5);
        expect(plate.polygons[0].points[0]).toEqual([0, 0]);
    });

    it('rotates the plate when the ring around its center is grabbed', () => {
        const plate = square();
        const h = harness(plate, { activeTool: 'edit' });
        // center (5,5) -> (50,50); ring radius 60 -> grab at (110, 50)
        h.down([11, 5], { ctrlKey: true }, { x: 110, y: 50 });
        expect(h.tool.isShiftDownForGizmo()).toBe(true);

        const { c2d, fills } = mockCtx();
        h.tool.render(c2d, 100, 100);
        expect(fills).toEqual(['#ffffff']);

        h.tool.onMouseMove({ ctrlKey: true } as MouseEvent, [5, 11], { x: 50, y: 110 }); // +90 deg on screen
        const rotated = h.tool.getTempPolygons()!.polygons[0].points as Coordinate[];
        expect(rotated).not.toEqual(plate.polygons[0].points);
        // Rotation about the center keeps every vertex the same distance from it
        const before = (plate.polygons[0].points as Coordinate[]).map(p => distance(p, [5, 5]));
        rotated.forEach((p, i) => expect(distance(p, [5, 5])).toBeCloseTo(before[i], 9));
        h.tool.onMouseMove({ ctrlKey: true } as MouseEvent, [-1, 5], { x: -10, y: 50 }); // crosses the +/-180 seam
        h.tool.onMouseMove({ ctrlKey: true } as MouseEvent, [5, 11], { x: 50, y: 110 });
        expect(h.onUpdate).toHaveBeenLastCalledWith(true);

        h.tool.onMouseUp({} as MouseEvent, null, { x: 0, y: 0 });
        expect(h.tool.isShiftDownForGizmo()).toBe(false);
    });

    it('uses the edited centroid for the ring hit test once temp polygons exist', () => {
        const plate = square();
        const h = harness(plate);
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.down([0, 0]);
        h.move([0, 0]);
        h.tool.onMouseUp({} as MouseEvent, null, { x: 0, y: 0 });
        // Shifting by metaKey with a click on the body (not the ring) starts a move.
        h.down([5, 0], { metaKey: true }, { x: 50, y: -30 });
        h.move([15, 0], { metaKey: true });
        expect((h.tool.getTempPolygons()!.polygons[0].points as Coordinate[])[2]).toEqual([expect.closeTo(20, 5), expect.closeTo(10, 5)]);
    });

    it('falls through to vertex editing when no plate is selected or it is missing', () => {
        const plate = square();
        const none = harness(plate, { selected: null });
        none.down([5, 5], { shiftKey: true });
        none.move([20, 20]);
        expect(none.tool.getTempPolygons()).toBeNull();

        const missing = harness(plate, { selected: 'ghost' });
        missing.down([5, 5], { shiftKey: true });
        missing.move([20, 20]);
        expect(missing.tool.getTempPolygons()).toBeNull();
        const { c2d, ctx } = mockCtx();
        missing.tool.render(c2d, 100, 100);
        none.tool.render(c2d, 100, 100);
        expect(ctx.save).not.toHaveBeenCalled();
    });

    it('skips the ring when the center does not project and treats the click as a move', () => {
        const plate = { ...square(), center: [175, 0] } as unknown as TectonicPlate;
        const h = harness(plate);
        h.down([5, 5], { shiftKey: true }, { x: 110, y: 50 });
        expect(h.tool.isShiftDownForGizmo()).toBe(false);
    });
});

describe('EditTool keys, deletion metadata and rendering', () => {
    it('applies on Enter, cancels on Escape and deletes the hovered vertex on Delete/Backspace', () => {
        const plate = plateWith([polygon('p', [[0, 0], [10, 0], [10, 10], [0, 10], [-5, 5]])]);
        const h = harness(plate);
        h.tool.onKeyDown({ key: 'Enter' } as KeyboardEvent);
        expect(h.onApply).toHaveBeenCalledOnce();
        h.tool.onKeyDown({ key: 'Delete' } as KeyboardEvent); // nothing hovered
        expect(h.onUpdate).not.toHaveBeenCalled();

        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 4 } });
        h.tool.onKeyDown({ key: 'Delete' } as KeyboardEvent);
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.tool.onKeyDown({ key: 'Backspace' } as KeyboardEvent);
        expect(h.tool.getTempPolygons()?.polygons[0].points).toEqual([[10, 0], [10, 10], [0, 10]]);

        h.tool.onKeyDown({ key: 'Escape' } as KeyboardEvent);
        h.tool.onKeyUp({ key: 'Escape' } as KeyboardEvent);
        expect(h.tool.getTempPolygons()).toBeNull();
        expect(h.onUpdate).toHaveBeenLastCalledWith(false);
    });

    it('drops incident edge metadata and renumbers later edges on a closed polygon', () => {
        const poly = {
            id: 'p', closed: true, points: [[0, 0], [10, 0], [10, 10], [0, 10], [-5, 5]],
            edgeMeta: [0, 1, 2, 3, 4].map(edgeIndex => ({ edgeIndex, kind: `k${edgeIndex}` })),
            riftEdgeIndices: [0, 2, 4],
            edgeStyles: [{ edgeIndex: 4, color: 'x' }, { edgeIndex: 1, color: 'y' }],
        };
        const h = harness({ id: 'plate-1', polygons: [poly] } as unknown as TectonicPlate);
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });
        const edited = h.tool.getTempPolygons()!.polygons[0];
        // deleting vertex 0 of a closed ring removes edges 4 (closing) and 0
        expect(edited.edgeMeta).toEqual([
            { edgeIndex: 0, kind: 'k1' }, { edgeIndex: 1, kind: 'k2' }, { edgeIndex: 2, kind: 'k3' },
        ]);
        expect(edited.riftEdgeIndices).toEqual([1]);
        expect(edited.edgeStyles).toEqual([{ edgeIndex: 0, color: 'y' }]);
    });

    it('keeps the last edge of an open polyline when deleting its first vertex', () => {
        const poly = {
            id: 'p', closed: false, points: [[0, 0], [10, 0], [10, 10], [0, 10]],
            riftEdgeIndices: [0, 1, 2],
        };
        const h = harness({ id: 'plate-1', polygons: [poly] } as unknown as TectonicPlate);
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 0 } });
        h.tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });
        const edited = h.tool.getTempPolygons()!.polygons[0];
        expect(edited.riftEdgeIndices).toEqual([0, 1]);
        expect(edited.edgeMeta).toBeUndefined();
    });

    it('clears stale hover targets that no longer exist', () => {
        const h = harness(square());
        h.hover({ type: 'vertex', data: { plateId: 'plate-1', polyIndex: 0, vertexIndex: 9 } });
        h.tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });
        expect(h.tool.getHoveredVertex()).toBeNull();
        h.hover({ type: 'vertex', data: { plateId: 'ghost', polyIndex: 0, vertexIndex: 0 } });
        h.tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });
        expect(h.tool.getHoveredVertex()).not.toBeNull(); // missing plate: nothing changes
        h.tool.onMouseDown({ button: 2 } as MouseEvent, null, { x: 0, y: 0 });
        expect(h.onUpdate).not.toHaveBeenCalled();
    });

    it('right click without a hovered vertex does nothing', () => {
        const h = harness(square());
        h.tool.onMouseDown({ button: 2 } as MouseEvent, [0, 0], { x: 0, y: 0 });
        expect(h.onUpdate).not.toHaveBeenCalled();
    });

    it('renders a snap ring at the cursor only when snapping and projectable', () => {
        const h = harness(square());
        const first = mockCtx();
        h.move([2, 3]);
        h.tool.render(first.c2d, 100, 100);
        expect(first.ctx.arc).not.toHaveBeenCalled();

        h.tool.snappingEnabled = true;
        const second = mockCtx();
        h.tool.render(second.c2d, 100, 100);
        expect(second.ctx.arc).toHaveBeenCalledWith(20, 30, 8, 0, Math.PI * 2);
        expect(second.ctx.strokeStyle).toBe('#00ff88');

        h.move([175, 0]);
        const third = mockCtx();
        h.tool.render(third.c2d, 100, 100);
        expect(third.ctx.arc).not.toHaveBeenCalled();
    });

    it('draws the rotation widget handle from the spin angle and skips unprojectable centers', () => {
        const h = harness(square());
        const { c2d, ctx, fills } = mockCtx();
        h.tool.drawRotationWidget(c2d, [175, 0]);
        expect(ctx.save).not.toHaveBeenCalled();
        h.tool.drawRotationWidget(c2d, [5, 5]);
        expect(ctx.arc).toHaveBeenNthCalledWith(1, 50, 50, 60, 0, Math.PI * 2);
        const [hx, hy] = (ctx.arc.mock.calls[1] as number[]);
        expect(hx).toBeCloseTo(50);
        expect(hy).toBeCloseTo(-10); // handle starts at 12 o'clock
        expect(fills).toEqual(['#ffff00']);
    });
});
