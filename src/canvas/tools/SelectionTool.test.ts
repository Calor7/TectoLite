import { describe, expect, it, vi } from 'vitest';
import { ProjectionManager } from '../ProjectionManager';
import { SelectionTool } from './SelectionTool';

function setup() {
    const onSelect = vi.fn();
    const onBoxSelect = vi.fn();
    const onHover = vi.fn();
    const tool = new SelectionTool({} as ProjectionManager, onSelect, onBoxSelect, onHover);
    return { tool, onSelect, onBoxSelect, onHover };
}

function mouse(overrides: Partial<MouseEvent> = {}): MouseEvent {
    return { button: 0, shiftKey: false, ctrlKey: false, altKey: false, ...overrides } as MouseEvent;
}

function mockCtx() {
    return {
        save: vi.fn(), restore: vi.fn(), setLineDash: vi.fn(), strokeRect: vi.fn(), fillRect: vi.fn()
    } as unknown as CanvasRenderingContext2D;
}

describe('SelectionTool', () => {
    it('plain left click selects with modifiers', () => {
        const { tool, onSelect } = setup();
        tool.onMouseDown(mouse({ ctrlKey: true, altKey: true }), [1, 2], { x: 3, y: 4 });
        expect(onSelect).toHaveBeenCalledWith([1, 2], { x: 3, y: 4 }, { shift: false, ctrl: true, alt: true });
    });

    it('ignores non-left buttons', () => {
        const { tool, onSelect } = setup();
        tool.onMouseDown(mouse({ button: 2 }), [1, 2], { x: 3, y: 4 });
        expect(onSelect).not.toHaveBeenCalled();
    });

    it('hovers when not box selecting, and mouse up without box is a no-op', () => {
        const { tool, onHover, onSelect, onBoxSelect } = setup();
        tool.onMouseMove(mouse(), [5, 6], { x: 7, y: 8 });
        expect(onHover).toHaveBeenCalledWith([5, 6], { x: 7, y: 8 });
        tool.onMouseUp(mouse(), null, { x: 0, y: 0 });
        expect(onSelect).not.toHaveBeenCalled();
        expect(onBoxSelect).not.toHaveBeenCalled();
    });

    it('shift-drag beyond 5px performs a box select and renders a normalized rectangle', () => {
        const { tool, onBoxSelect, onHover } = setup();
        tool.onMouseDown(mouse({ shiftKey: true }), null, { x: 50, y: 40 });
        tool.onMouseMove(mouse({ shiftKey: true }), null, { x: 20, y: 10 });
        expect(onHover).not.toHaveBeenCalled();

        const ctx = mockCtx();
        tool.render(ctx, 100, 100);
        expect(ctx.strokeRect).toHaveBeenCalledWith(20, 10, 30, 30);
        expect(ctx.fillRect).toHaveBeenCalledWith(20, 10, 30, 30);

        tool.onMouseUp(mouse({ shiftKey: true }), null, { x: 20, y: 10 });
        expect(onBoxSelect).toHaveBeenCalledWith({ x: 50, y: 40 }, { x: 20, y: 10 }, { shift: true, ctrl: false, alt: false });

        // box state cleared
        const ctx2 = mockCtx();
        tool.render(ctx2, 100, 100);
        expect(ctx2.strokeRect).not.toHaveBeenCalled();
    });

    it('a tiny shift-drag falls back to a point select', () => {
        const { tool, onBoxSelect, onSelect } = setup();
        tool.onMouseDown(mouse({ shiftKey: true }), null, { x: 50, y: 40 });
        tool.onMouseMove(mouse({ shiftKey: true }), null, { x: 52, y: 43 });
        tool.onMouseUp(mouse({ shiftKey: true }), [9, 9], { x: 52, y: 43 });
        expect(onBoxSelect).not.toHaveBeenCalled();
        expect(onSelect).toHaveBeenCalledWith([9, 9], { x: 52, y: 43 }, { shift: true, ctrl: false, alt: false });
    });

    it('cancel aborts box selection', () => {
        const { tool, onBoxSelect, onHover } = setup();
        tool.onMouseDown(mouse({ shiftKey: true }), null, { x: 0, y: 0 });
        tool.cancel();
        tool.onKeyDown({} as KeyboardEvent);
        tool.onKeyUp({} as KeyboardEvent);
        tool.onMouseMove(mouse(), null, { x: 100, y: 100 });
        expect(onHover).toHaveBeenCalled();
        tool.onMouseUp(mouse(), null, { x: 100, y: 100 });
        expect(onBoxSelect).not.toHaveBeenCalled();
    });
});
