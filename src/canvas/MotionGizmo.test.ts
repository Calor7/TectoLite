import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_MOTION_LABEL_OPTIONS, MotionGizmo, resolveMotionLabelStyle } from './MotionGizmo';
import type { ProjectionManager } from './ProjectionManager';

describe('MotionGizmo velocity labels', () => {
    it('colors the approach to the realistic maximum, then uses a warning outline above it', () => {
        const options = {
            normalColor: '#ffffff',
            useSpeedGradient: true,
            highSpeedColor: '#ff0000',
            normalSpeedMaxCmYr: 6,
            highSpeedCmYr: 8,
            outlineStartSpeedCmYr: 15,
            outlineFullSpeedCmYr: 20,
        };

        expect(resolveMotionLabelStyle(5, options)).toEqual({
            fillColor: '#ffffff', warningOutlineColor: null,
        });
        expect(resolveMotionLabelStyle(7, options)).toEqual({
            fillColor: '#ff8080', warningOutlineColor: null,
        });
        expect(resolveMotionLabelStyle(8, options)).toEqual({
            fillColor: '#ff0000', warningOutlineColor: null,
        });
        expect(resolveMotionLabelStyle(15, options)).toEqual({
            fillColor: '#ff0000', warningOutlineColor: null,
        });
        expect(resolveMotionLabelStyle(16, options)).toEqual({
            fillColor: '#ff0000', warningOutlineColor: 'rgba(255, 0, 0, 0.2)',
        });
        expect(resolveMotionLabelStyle(20, options)).toEqual({
            fillColor: '#ff0000', warningOutlineColor: 'rgba(255, 0, 0, 1)',
        });
        expect(resolveMotionLabelStyle(16, { ...options, useSpeedGradient: false })).toEqual({
            fillColor: '#ffffff', warningOutlineColor: null,
        });
    });

    it('draws both speed labels in white with a dark outline over map colors', () => {
        const textCalls: Array<{ kind: 'fill' | 'stroke'; text: string; color: string }> = [];
        const context = {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineCap: 'butt',
            textAlign: 'start',
            textBaseline: 'alphabetic',
            font: '',
            save: () => undefined,
            restore: () => undefined,
            beginPath: () => undefined,
            arc: () => undefined,
            fill: () => undefined,
            stroke: () => undefined,
            moveTo: () => undefined,
            lineTo: () => undefined,
            fillText(text: string) {
                const style = (this as unknown as { fillStyle: string }).fillStyle;
                textCalls.push({ kind: 'fill', text, color: style });
            },
            strokeText(text: string) {
                const style = (this as unknown as { strokeStyle: string }).strokeStyle;
                textCalls.push({ kind: 'stroke', text, color: style });
            },
        } as unknown as CanvasRenderingContext2D;
        const projection = {
            project: ([longitude, latitude]: [number, number]) => [400 + longitude, 240 - latitude],
        } as unknown as ProjectionManager;
        const gizmo = new MotionGizmo();
        gizmo.setMode('drag_target');
        gizmo.setPlate('plate', { position: [90, 0], rate: 0.2 });
        expect(gizmo.isActive()).toBe(true);
        expect(gizmo.getPlateId()).toBe('plate');
        expect(gizmo.isDragging()).toBe(false);

        gizmo.render(context, projection, [0, 0], 6371);

        expect(textCalls.find(call => call.kind === 'fill' && call.text.includes('cm/yr'))?.color).toBe('#ffffff');

        for (const unit of ['°/Ma', 'cm/yr']) {
            const fill = textCalls.find(call => call.kind === 'fill' && call.text.includes(unit));
            const outline = textCalls.find(call => call.kind === 'stroke' && call.text.includes(unit));
            expect(fill?.color).toBe('#ffffff');
            expect(outline?.color).toBe('rgba(0, 0, 0, 0.9)');
        }

        textCalls.length = 0;
        gizmo.setLabelOptions({
            normalColor: '#fefefe',
            useSpeedGradient: true,
            highSpeedColor: '#ff0000',
            normalSpeedMaxCmYr: 18,
            highSpeedCmYr: 20,
            outlineStartSpeedCmYr: 20,
            outlineFullSpeedCmYr: 25,
        });
        gizmo.setPlate('plate', { position: [90, 0], rate: 1.9 });
        gizmo.render(context, projection, [0, 0], 6371);
        expect(textCalls.find(call => call.kind === 'fill' && call.text.includes('cm/yr'))?.color).toBe('#ff0000');
        expect(textCalls.some(call => call.kind === 'stroke'
            && call.text.includes('cm/yr')
            && call.color.startsWith('rgba(255, 0, 0,'))).toBe(true);

        gizmo.clear();
        expect(gizmo.isActive()).toBe(false);
        expect(gizmo.getPlateId()).toBeNull();
    });
});

// Simple equirectangular projection: 2px per degree, origin at (400, 240).
function linearProjection(hidden: (c: [number, number]) => boolean = () => false) {
    return {
        project: (c: [number, number]) => (hidden(c) ? null : [400 + c[0] * 2, 240 - c[1] * 2]),
        invert: (x: number, y: number) => (x < 0 ? null : [(x - 400) / 2, (240 - y) / 2]),
    } as unknown as ProjectionManager;
}

function recordingContext() {
    const fills: string[] = [];
    const strokes: string[] = [];
    const ctx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
        textAlign: 'start', textBaseline: 'alphabetic', font: '',
        save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
        fill() { fills.push(ctx.fillStyle); },
        stroke() { strokes.push(ctx.strokeStyle); },
        fillText: vi.fn(), strokeText: vi.fn(),
    };
    return { ctx, fills, strokes, c2d: ctx as unknown as CanvasRenderingContext2D };
}

describe('MotionGizmo interaction', () => {
    const center: [number, number] = [0, 0];

    function northPoleGizmo(rate = 1) {
        const gizmo = new MotionGizmo();
        gizmo.setPlate('p', { position: [0, 90], rate });
        return gizmo;
    }

    it('is inert without a plate', () => {
        const gizmo = new MotionGizmo();
        const projection = linearProjection();
        expect(gizmo.isDragging()).toBe(false);
        expect(gizmo.hitTest(0, 0, projection, center)).toBeNull();
        expect(gizmo.updateDrag(0, 0, projection, center)).toBeNull();
        expect(gizmo.endDrag()).toBeNull();
        gizmo.startDrag('pole', 0, 0);
        expect(gizmo.isDragging()).toBe(false);
        const { c2d, ctx } = recordingContext();
        gizmo.render(c2d, projection, center, 6371);
        expect(ctx.save).not.toHaveBeenCalled();
    });

    it('hit-tests the pole, the arrow tip, the arrow body and empty space', () => {
        const gizmo = northPoleGizmo(1);
        const projection = linearProjection();
        // pole [0,90] -> (400,60); arc runs along the equator from lon 0 to lon 33 -> x 400..466
        expect(gizmo.hitTest(405, 62, projection, center)).toBe('pole');
        expect(gizmo.hitTest(466, 240, projection, center)).toBe('rate');
        expect(gizmo.hitTest(430, 244, projection, center)).toBe('rate');
        expect(gizmo.hitTest(430, 260, projection, center)).toBeNull();
        // hidden pole and tip still allow hitting the body
        const hidden = linearProjection(c => c[1] > 80 || c[0] > 32);
        expect(gizmo.hitTest(405, 62, hidden, center)).toBeNull();
        expect(gizmo.hitTest(420, 240, hidden, center)).toBe('rate');
    });

    it('handles a zero-rate arc whose projected segments are degenerate', () => {
        const gizmo = northPoleGizmo(0);
        const projection = linearProjection();
        expect(gizmo.hitTest(403, 240, projection, center)).toBe('rate');
        // outside the tip radius, every degenerate (zero-length) segment is measured as a point
        expect(gizmo.hitTest(420, 240, projection, center)).toBeNull();
    });

    it('drags the pole to the inverted mouse position and ignores off-globe positions', () => {
        const gizmo = northPoleGizmo();
        const projection = linearProjection();
        gizmo.startDrag(null, 0, 0);
        expect(gizmo.updateDrag(420, 200, projection, center)).toBeNull();
        gizmo.startDrag('pole', 400, 60);
        expect(gizmo.isDragging()).toBe(true);
        expect(gizmo.updateDrag(420, 200, projection, center)).toEqual({ polePosition: [10, 20] });
        expect(gizmo.updateDrag(-1, 200, projection, center)).toBeNull();

        // setPlate on the same plate while dragging keeps the in-progress drag
        gizmo.setPlate('p', { position: [50, 50], rate: 5 });
        expect(gizmo.endDrag()).toEqual({ polePosition: [10, 20], rate: 1 });
        expect(gizmo.isDragging()).toBe(false);
        gizmo.setPlate('p', { position: [50, 50], rate: 5 });
        expect(gizmo.endDrag()).toEqual({ polePosition: [50, 50], rate: 5 });
    });

    it('classic rate drag measures the signed angle around the pole', () => {
        const gizmo = northPoleGizmo();
        const projection = linearProjection();
        gizmo.startDrag('rate', 466, 240);
        expect(gizmo.updateDrag(400 + 66 * 2, 240, projection, center)).toEqual({ rate: 2 });
        expect(gizmo.updateDrag(400 - 33 * 2, 240, projection, center)).toEqual({ rate: -1 });
        // mouse at the pole: rotation plane undefined
        expect(gizmo.updateDrag(400, 60, projection, center)).toBeNull();
        expect(gizmo.updateDrag(-5, 240, projection, center)).toBeNull();
        expect(gizmo.endDrag()?.rate).toBe(-1);
    });

    it('dynamic-pole rate drag derives a new pole perpendicular to center and mouse', () => {
        const gizmo = northPoleGizmo();
        gizmo.setMode('dynamic_pole');
        const projection = linearProjection();
        gizmo.startDrag('rate', 0, 0);
        const result = gizmo.updateDrag(400 + 33 * 2, 240, projection, center)!;
        expect(result.rate).toBe(1);
        expect(result.polePosition![1]).toBeCloseTo(90);
        // southward drag puts the pole on the equator
        const south = gizmo.updateDrag(400, 240 + 33 * 2, projection, center)!;
        expect(south.polePosition![1]).toBeCloseTo(0);
        expect(south.polePosition![0]).toBeCloseTo(90);
        // mouse on the plate center: no defined axis
        expect(gizmo.updateDrag(400, 240, projection, center)).toBeNull();
    });

    it('renders highlighted handles while dragging and skips the pole when it is off-screen', () => {
        const gizmo = northPoleGizmo();
        const { c2d, fills, ctx } = recordingContext();
        gizmo.startDrag('pole', 0, 0);
        gizmo.render(c2d, linearProjection(), center, 6371);
        expect(fills).toContain('#ff6b6b');
        expect(ctx.fillText).toHaveBeenCalledWith('EP', expect.any(Number), expect.any(Number));
        gizmo.endDrag();

        const rateDrag = recordingContext();
        gizmo.startDrag('rate', 0, 0);
        gizmo.render(rateDrag.c2d, linearProjection(c => c[1] > 80), center, 6371);
        expect(rateDrag.fills).toEqual(['#5dade2']);
        expect(rateDrag.strokes[0]).toBe('#3498db');
        expect(rateDrag.ctx.fillText).not.toHaveBeenCalledWith('EP', expect.any(Number), expect.any(Number));
    });

    it('draws no arrow when the arc or plate center cannot be projected', () => {
        const gizmo = northPoleGizmo();
        const none = recordingContext();
        gizmo.render(none.c2d, linearProjection(() => true), center, 6371);
        expect(none.ctx.strokeText).not.toHaveBeenCalled();
        expect(none.ctx.restore).toHaveBeenCalledOnce();

        const noCenter = recordingContext();
        gizmo.render(noCenter.c2d, linearProjection(c => c[0] === 0 && c[1] === 0), center, 6371);
        expect(noCenter.ctx.strokeText).not.toHaveBeenCalled();
        expect(noCenter.fills).toEqual(['#e74c3c']);
    });

    it('resolves label styles for negative speeds by magnitude', () => {
        expect(resolveMotionLabelStyle(-30, DEFAULT_MOTION_LABEL_OPTIONS))
            .toEqual(resolveMotionLabelStyle(30, DEFAULT_MOTION_LABEL_OPTIONS));
    });
});
