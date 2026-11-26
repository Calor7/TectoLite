import { describe, expect, it, vi } from 'vitest';
import { Coordinate } from '../../types';
import { ProjectionManager } from '../ProjectionManager';
import { PathInputTool } from './PathInputTool';

type Ctx = CanvasRenderingContext2D & { calls: string[] };

function mockCtx(): Ctx {
    const calls: string[] = [];
    const ctx: Record<string, unknown> = { calls };
    for (const name of ['save', 'restore', 'beginPath', 'stroke', 'fill', 'arc', 'setLineDash', 'fillText']) {
        ctx[name] = vi.fn((...args: unknown[]) => calls.push(`${name}:${JSON.stringify(args)}`));
    }
    return ctx as unknown as Ctx;
}

function setup(options: { project?: (c: Coordinate) => [number, number] | null } = {}) {
    const path = vi.fn();
    const project = vi.fn(options.project ?? ((c: Coordinate) => [c[0] * 10, c[1] * 10] as [number, number]));
    const pm = { project, getPathGenerator: () => path } as unknown as ProjectionManager;
    const onUpdate = vi.fn();
    const onComplete = vi.fn();
    const onCancel = vi.fn();
    const tool = new PathInputTool(pm, onUpdate, onComplete, onCancel, 2, '#abcdef', () => 1000);
    return { tool, path, project, onUpdate, onComplete, onCancel };
}

const left = { button: 0 } as MouseEvent;
const right = { button: 2 } as MouseEvent;
const middle = { button: 1 } as MouseEvent;
const key = (k: string) => ({ key: k }) as KeyboardEvent;
const at = (x: number, y: number) => ({ x, y });

describe('PathInputTool', () => {
    it('activate resets and reports zero points', () => {
        const { tool, onUpdate } = setup();
        tool.activate();
        expect(onUpdate).toHaveBeenCalledWith(0);
    });

    it('collects points on left click and ignores null geo / other buttons', () => {
        const { tool, onUpdate } = setup();
        tool.onMouseDown(left, null, at(0, 0));
        tool.onMouseDown(middle, [1, 1], at(10, 10));
        expect(onUpdate).not.toHaveBeenCalled();
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onMouseDown(left, [2, 2], at(20, 20));
        expect(onUpdate.mock.calls.map(c => c[0])).toEqual([1, 2]);
    });

    it('right click removes the last point and stops drawing when empty', () => {
        const { tool, onUpdate, onComplete } = setup();
        tool.onMouseDown(right, [0, 0], at(0, 0)); // nothing to remove
        expect(onUpdate).not.toHaveBeenCalled();
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onMouseDown(right, [0, 0], at(0, 0));
        expect(onUpdate).toHaveBeenLastCalledWith(0);
        // Not drawing anymore: a new click starts a fresh path
        tool.onMouseDown(left, [3, 3], at(30, 30));
        tool.onMouseDown(left, [4, 4], at(40, 40));
        tool.forceComplete();
        expect(onComplete).toHaveBeenCalledWith([[3, 3], [4, 4]]);
    });

    it('double click completes only when minimum points are reached', () => {
        const { tool, onComplete, onUpdate } = setup();
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onDoubleClick(left, [1, 1], at(10, 10));
        expect(onComplete).not.toHaveBeenCalled();
        tool.onMouseDown(left, [2, 2], at(20, 20));
        tool.onDoubleClick(left, [2, 2], at(20, 20));
        expect(onComplete).toHaveBeenCalledWith([[1, 1], [2, 2]]);
        expect(onUpdate).toHaveBeenLastCalledWith(0);
        // completed path is cleared
        tool.forceComplete();
        expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it('polygon mode requires three points', () => {
        const { tool, onComplete } = setup();
        tool.configurePolygonMode();
        expect(tool.isLineMode).toBe(false);
        expect(tool.minPoints).toBe(3);
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onMouseDown(left, [2, 2], at(20, 20));
        tool.onKeyDown(key('Enter'));
        expect(onComplete).not.toHaveBeenCalled();
        tool.onMouseDown(left, [3, 1], at(30, 10));
        tool.onKeyDown(key('Enter'));
        expect(onComplete).toHaveBeenCalledWith([[1, 1], [2, 2], [3, 1]]);
    });

    it('Backspace pops points, Escape cancels, other keys are ignored', () => {
        const { tool, onUpdate, onCancel } = setup();
        tool.onKeyDown(key('Backspace'));
        expect(onUpdate).not.toHaveBeenCalled();
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onMouseDown(left, [2, 2], at(20, 20));
        tool.onKeyDown(key('Backspace'));
        expect(onUpdate).toHaveBeenLastCalledWith(1);
        tool.onKeyDown(key('Backspace'));
        expect(onUpdate).toHaveBeenLastCalledWith(0);
        tool.onKeyDown(key('x'));
        tool.onKeyUp(key('x'));
        tool.onMouseUp(left, null, at(0, 0));
        tool.onKeyDown(key('Escape'));
        expect(onCancel).not.toHaveBeenCalled(); // nothing to cancel
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.onKeyDown(key('Escape'));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onUpdate).toHaveBeenLastCalledWith(0);
    });

    it('deactivate cancels an in-progress path', () => {
        const { tool, onCancel } = setup();
        tool.onMouseDown(left, [1, 1], at(10, 10));
        tool.deactivate();
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('snaps clicks to the nearest candidate within the pixel threshold', () => {
        const { tool, onComplete } = setup({
            project: c => (c[0] === 99 ? null : [c[0] * 10, c[1] * 10])
        });
        tool.setSnapCandidateProvider(() => [[99, 99], [5, 5], [5.5, 5]]);
        // snapping disabled: raw geo kept
        tool.onMouseDown(left, [5.05, 5.05], at(50.5, 50.5));
        tool.snappingEnabled = true;
        // within 12px of (50,50) -> snap to [5,5]; (55,50) is farther
        tool.onMouseDown(left, [5.1, 5.1], at(51, 51));
        // far from all candidates -> raw geo
        tool.onMouseDown(left, [0, 0], at(0, 0));
        tool.forceComplete();
        expect(onComplete).toHaveBeenCalledWith([[5.05, 5.05], [5, 5], [0, 0]]);
    });

    it('render does nothing when idle', () => {
        const { tool } = setup();
        const ctx = mockCtx();
        tool.render(ctx, 100, 100);
        expect(ctx.calls).toEqual([]);
    });

    it('renders segments, distance labels, elastic line, vertices and snap ring', () => {
        const { tool, path } = setup();
        tool.configureLineMode();
        expect(tool.isLineMode).toBe(true);
        tool.onMouseDown(left, [0, 0], at(0, 0));
        tool.onMouseDown(left, [0, 1], at(0, 10));
        tool.snappingEnabled = true;
        tool.onMouseMove(left, [1, 1], at(10, 10));
        const ctx = mockCtx();
        tool.render(ctx, 100, 100);

        expect(ctx.setLineDash).toHaveBeenCalledWith([8, 4]);
        // one committed segment + one elastic segment
        expect(path).toHaveBeenCalledTimes(2);
        expect(path.mock.calls[0][0]).toEqual({ type: 'LineString', coordinates: [[0, 0], [0, 1]] });
        expect(path.mock.calls[1][0]).toEqual({ type: 'LineString', coordinates: [[0, 1], [1, 1]] });
        // 1 degree on a 1000km-radius sphere ~ 17 km
        const texts = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0]);
        expect(texts).toEqual(['17 km', '17 km']);
        // two vertices + one snap ring (radius 8)
        const arcs = (ctx.arc as ReturnType<typeof vi.fn>).mock.calls;
        expect(arcs.filter(a => a[2] === 4)).toHaveLength(2);
        expect(arcs.filter(a => a[2] === 8)).toEqual([[10, 10, 8, 0, Math.PI * 2]]);
        expect(ctx.strokeStyle).toBe('#00ff88');
        expect(ctx.restore).toHaveBeenCalled();
    });

    it('skips labels and vertices that do not project, and omits dash in polygon mode', () => {
        const { tool } = setup({ project: () => null });
        tool.configurePolygonMode();
        tool.onMouseDown(left, [0, 0], at(0, 0));
        tool.onMouseDown(left, [0, 1], at(0, 10));
        tool.onMouseMove(left, [1, 1], at(10, 10));
        const ctx = mockCtx();
        tool.render(ctx, 100, 100);
        expect(ctx.setLineDash).not.toHaveBeenCalled();
        expect(ctx.fillText).not.toHaveBeenCalled();
        expect(ctx.arc).not.toHaveBeenCalled();
        expect(ctx.fillStyle).toBe('#ffffff');
    });

    it('does not draw an elastic line without a mouse position', () => {
        const { tool, path } = setup();
        tool.onMouseDown(left, [0, 0], at(0, 0));
        tool.onMouseMove(left, null, at(0, 0));
        const ctx = mockCtx();
        tool.render(ctx, 100, 100);
        expect(path).not.toHaveBeenCalled();
        expect(ctx.arc).toHaveBeenCalledTimes(1);
        expect(ctx.fillStyle).toBe('#abcdef');
    });
});
