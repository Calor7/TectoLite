import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultAppState, type TectonicPlate } from '../types';
import { TimelineSystem, type TimelineHost } from './TimelineSystem';

vi.mock('../ui/Fields', () => ({ prepareFields: vi.fn() }));

// A small DOM recorder keeps these tests in the existing Node test environment.
// It counts the actual nodes built by TimelineSystem and exposes their handlers.
class ElementRecorder {
    children: ElementRecorder[] = [];
    className = '';
    textContent = '';
    value = '';
    type = '';
    title = '';
    disabled = false;
    checked = false;
    style = {};
    attributes = new Map<string, string>();
    onclick?: (event: { target: ElementRecorder; stopPropagation(): void }) => void;
    onchange?: () => void;
    classList = { toggle: vi.fn() };
    constructor(public tagName: string) { }
    set innerHTML(_value: string) { this.children = []; }
    appendChild(child: ElementRecorder) { this.children.push(child); return child; }
    append(...children: ElementRecorder[]) { this.children.push(...children); }
    setAttribute(name: string, value: string) { this.attributes.set(name, value); }
    click() { if (!this.disabled) this.onclick?.({ target: this, stopPropagation: vi.fn() }); }
    all(predicate: (node: ElementRecorder) => boolean): ElementRecorder[] {
        return this.children.flatMap(child => [...(predicate(child) ? [child] : []), ...child.all(predicate)]);
    }
}

function plate(id: string, segmentCount: number): TectonicPlate {
    return {
        id, name: id, color: '#123456', visible: true, locked: false,
        polygons: [], features: [], initialPolygons: [], initialFeatures: [], geometryStages: [], events: [],
        center: [0, 0], birthTime: 0, deathTime: null, connectedRiftIds: [],
        motionSegments: Array.from({ length: segmentCount }, (_, time) => ({
            time, eulerPole: { position: [10, 20], rate: 0.5 },
        })),
    };
}

function setup(plates: TectonicPlate[]) {
    vi.stubGlobal('window', { innerWidth: 1200, innerHeight: 800 });
    let createdNodes = 0;
    vi.stubGlobal('document', {
        createElement: (tag: string) => {
            // Fail promptly on a regression instead of exhausting the test runner.
            if (++createdNodes > 5000) throw new Error('History rendering created an unbounded DOM');
            return new ElementRecorder(tag.toUpperCase());
        },
        createTextNode: (text: string) => Object.assign(new ElementRecorder('#text'), { textContent: text }),
    });
    const state = createDefaultAppState();
    state.world.plates = plates;
    const host: TimelineHost = {
        getState: () => state, pushState: vi.fn(), updateUI: vi.fn(),
        setTime: vi.fn(), showModal: vi.fn(), deletePlates: vi.fn(),
    };
    const timeline = new TimelineSystem(host);
    const container = new ElementRecorder('DIV');
    timeline.setContainer(container as unknown as HTMLElement);
    const rows = () => container.all(node => node.className.startsWith('timeline-item '));
    const inputs = () => container.all(node => node.tagName === 'INPUT');
    const button = (name: string) => container.all(node => node.tagName === 'BUTTON' && node.textContent === name)[0];
    const status = () => container.all(node => node.attributes.has('aria-live'))[0]?.textContent;
    return { timeline, host, state, container, rows, inputs, button, status };
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

function stage(time: number, interpolation?: 'spherical') {
    return {
        time, features: [], ...(interpolation ? { interpolation } : {}),
        polygons: [{ id: `poly-${time}`, closed: true, points: [[0, 0], [10, 0], [10, 10], [0, 10]] }],
    } as unknown as TectonicPlate['geometryStages'][number];
}

function richPlate(id: string, overrides: Partial<TectonicPlate> = {}): TectonicPlate {
    return {
        ...plate(id, 0),
        motionSegments: [{ time: 0, eulerPole: { position: [10, 20], rate: 0.5 } }],
        geometryStages: [stage(0)],
        ...overrides,
    };
}

describe('timeline event editing', () => {
    type UI = ReturnType<typeof setup>;
    const rowByLabel = (ui: UI, label: string) => ui.rows().find(row =>
        row.all(node => node.className === 'timeline-label')[0].textContent === label)!;
    const expand = (ui: UI, label: string) => {
        const row = rowByLabel(ui, label);
        row.children[0].click();
        return row.all(node => node.tagName === 'INPUT');
    };
    const change = (input: ElementRecorder, value: string) => { input.value = value; input.onchange?.(); };
    const confirmDelete = (ui: UI, label: string) => {
        rowByLabel(ui, label).all(node => node.tagName === 'BUTTON')[0].click();
        const dialog = vi.mocked(ui.host.showModal).mock.calls.at(-1)![0];
        return dialog;
    };

    it('does nothing without a container and lists world events with plate prefixes in time order', () => {
        const a = richPlate('A', { birthTime: 3 });
        const b = richPlate('B', {
            birthTime: 1,
            events: [
                { id: 'split-1', time: 2, type: 'split', data: null },
                { id: 'fuse-1', time: 4, type: 'fusion', data: null },
                { id: 'mc', time: 5, type: 'motion_change', data: null },
            ],
        });
        b.motionSegments[0].time = 1;
        b.geometryStages = [stage(1), stage(6, 'spherical')];
        a.motionSegments[0].time = 3;
        const ui = setup([a, b]);
        new TimelineSystem(ui.host).render(a); // no container: no throw

        ui.timeline.render(null);
        const labels = ui.rows().map(row => row.all(n => n.className === 'timeline-label')[0].textContent);
        expect(labels).toEqual([
            '[B] Plate Formed', '[B] Motion #1', '[B] Plate Split', '[A] Plate Formed', '[A] Motion #1',
            '[B] Plate Fusion', '[B] Shape Edit',
        ]);
        expect(ui.rows().map(r => r.className)).toContain('timeline-item type-fuse');
        expect(ui.container.all(n => n.attributes.has('aria-live'))).toHaveLength(0);

        ui.timeline.render(b);
        const shapeRow = rowByLabel(ui, 'Shape Edit');
        expect(shapeRow.children[0].children.map(c => c.className)).toContain('timeline-time');
        expect(rowByLabel(ui, 'Plate Formed').children[0].children[1].textContent).toBe('1.0');
    });

    it('shows a placeholder when the world has no plates', () => {
        const ui = setup([]);
        ui.timeline.render(null);
        expect(ui.container.all(n => n.className === 'empty-message')[0].textContent)
            .toBe('Select a plate to see its history.');
    });

    it('does not expand when clicking a button or input inside the header', () => {
        const ui = setup([richPlate('A')]);
        ui.timeline.render(ui.state.world.plates[0]);
        const row = rowByLabel(ui, 'Plate Formed');
        row.children[0].onclick?.({ target: new ElementRecorder('INPUT'), stopPropagation: vi.fn() });
        row.children[0].onclick?.({ target: new ElementRecorder('BUTTON'), stopPropagation: vi.fn() });
        expect(row.classList.toggle).not.toHaveBeenCalled();
        expect(ui.inputs()).toHaveLength(0);
    });

    it('toggles shape interpolation from the shape editor', () => {
        const p = richPlate('A', { geometryStages: [stage(0), stage(5)] });
        const ui = setup([p]);
        ui.timeline.render(p);
        const [time, animate] = expand(ui, 'Shape Edit');
        expect(time.value).toBe('5.0');
        expect(animate.checked).toBe(false);
        animate.checked = true; animate.onchange?.();
        expect(p.geometryStages[1].interpolation).toBe('spherical');
        animate.checked = false; animate.onchange?.();
        expect(p.geometryStages[1].interpolation).toBeUndefined();
        expect(ui.host.pushState).toHaveBeenCalledTimes(2);
        expect(ui.host.updateUI).toHaveBeenCalledTimes(2);
    });

    it('labels the time field Elapsed Myr in a scenario and ignores non-numeric input', () => {
        const p = richPlate('A');
        const ui = setup([p]);
        ui.state.world.scenario = { id: 's', title: 't', kind: 'future', duration: 10, startAge: 0, summary: '' } as never;
        ui.timeline.render(p);
        const [time, cascade] = expand(ui, 'Plate Formed');
        expect(cascade.checked).toBe(true);
        expect(ui.container.all(n => n.className === 'timeline-row-label')[0].textContent).toBe('Elapsed Myr');
        change(time, 'abc');
        expect(ui.host.pushState).not.toHaveBeenCalled();
    });

    it('moves a root plate birth with and without cascading its later records', () => {
        const p = richPlate('A', {
            geometryStages: [stage(0), stage(4)],
            events: [{ id: 'e', time: 6, type: 'fusion', data: null }],
        });
        const ui = setup([p]);
        ui.timeline.render(p);
        let [time] = expand(ui, 'Plate Formed');
        change(time, '2');
        expect(p.birthTime).toBe(2);
        expect(p.motionSegments.map(s => s.time)).toEqual([2]);
        expect(p.geometryStages.map(s => s.time)).toEqual([2, 6]);
        expect(p.events[0].time).toBe(8);

        ui.timeline.render(p);
        const inputs = expand(ui, 'Plate Formed');
        time = inputs[0];
        inputs[1].checked = false;
        change(time, '3');
        expect(p.birthTime).toBe(3);
        expect(p.motionSegments[0].time).toBe(2);
        expect(ui.host.setTime).toHaveBeenCalledTimes(2);
    });

    it('updates the parent and sibling when a legacy split child birth moves', () => {
        const parent = richPlate('P', { events: [{ id: 'split', time: 5, type: 'split', data: null }] });
        const child = richPlate('C', { birthTime: 5, parentPlateId: 'P', geometryStages: [stage(5)] });
        child.motionSegments[0].time = 5;
        const sibling = richPlate('S', { birthTime: 5, parentPlateId: 'P', geometryStages: [stage(5)],
            events: [{ id: 'later', time: 9, type: 'fusion', data: null }] });
        sibling.motionSegments[0].time = 5;
        const ui = setup([parent, child, sibling]);
        ui.timeline.render(child);
        const [time] = expand(ui, 'Plate Formed');
        change(time, '7');
        expect(child.birthTime).toBe(7);
        expect(parent.deathTime).toBe(7);
        expect(parent.events[0].time).toBe(7);
        expect(sibling.birthTime).toBe(7);
        expect(sibling.motionSegments[0].time).toBe(7);
        expect(sibling.geometryStages[0].time).toBe(7);
        expect(sibling.events[0].time).toBe(11);
    });

    it('retimes a real lifecycle transition and reports invalid times in a modal', () => {
        const parent = richPlate('P', { deathTime: 5, events: [{ id: 'split', time: 5, type: 'split', data: null }] });
        const child = richPlate('C', { birthTime: 5, parentPlateId: 'P', geometryStages: [stage(5)] });
        child.motionSegments[0].time = 5;
        const ui = setup([parent, child]);
        ui.timeline.render(parent);
        let [time] = expand(ui, 'Plate Split');
        change(time, '6');
        expect(parent.deathTime).toBe(6);
        expect(child.birthTime).toBe(6);
        expect(ui.host.showModal).not.toHaveBeenCalled();

        ui.timeline.render(parent);
        [time] = expand(ui, 'Plate Split');
        change(time, '-1');
        const dialog = vi.mocked(ui.host.showModal).mock.calls[0][0];
        expect(dialog.title).toBe('Cannot move this event');
        expect(dialog.content).toMatch(/zero or later/);
        dialog.buttons[0].onClick();
        expect(parent.deathTime).toBe(6);
    });

    it('moves a legacy split, its children and a fusion event', () => {
        const parent = richPlate('P', { events: [
            { id: 'split', time: 5, type: 'split', data: null },
            { id: 'fuse', time: 8, type: 'fusion', data: null },
        ] });
        const child = richPlate('C', { birthTime: 5, parentPlateId: 'P', geometryStages: [stage(5)],
            events: [{ id: 'x', time: 9, type: 'fusion', data: null }] });
        child.motionSegments[0].time = 5;
        const ui = setup([parent, child]);
        ui.timeline.render(parent);
        change(expand(ui, 'Plate Split')[0], '6');
        expect(parent.events[0].time).toBe(6);
        expect(parent.deathTime).toBe(6);
        expect(child.birthTime).toBe(6);
        expect(child.motionSegments[0].time).toBe(6);
        expect(child.events[0].time).toBe(10);

        ui.timeline.render(parent);
        change(expand(ui, 'Plate Fusion')[0], '9.5');
        expect(parent.events[1].time).toBe(9.5);
    });

    it('re-sorts motion segments and shape stages after editing their times', () => {
        const p = richPlate('A', {
            motionSegments: [
                { time: 0, eulerPole: { position: [10, 20], rate: 0.5 } },
                { time: 4, eulerPole: { position: [30, 40], rate: 1 } },
            ],
            geometryStages: [stage(0), stage(3), stage(6)],
        });
        const ui = setup([p]);
        ui.timeline.render(p);
        change(expand(ui, 'Motion #1')[0], '5');
        expect(p.motionSegments.map(s => s.eulerPole.rate)).toEqual([1, 0.5]);

        ui.timeline.render(p);
        const shapeRows = ui.rows().filter(r => r.className === 'timeline-item type-shape');
        shapeRows[0].children[0].click();
        change(shapeRows[0].all(n => n.tagName === 'INPUT')[0], '7');
        expect(p.geometryStages.map(s => s.time)).toEqual([0, 6, 7]);
    });

    it('edits an Euler pole position and ignores invalid coordinates', () => {
        const p = richPlate('A');
        const ui = setup([p]);
        ui.timeline.render(p);
        const [, rate, lat, lon] = expand(ui, 'Motion #1');
        expect(rate.value).toBe('0.5');
        expect([lat.value, lon.value]).toEqual(['20.0', '10.0']);
        lat.value = '45'; lon.value = '-30'; lat.onchange?.();
        expect(p.motionSegments[0].eulerPole.position).toEqual([-30, 45]);
        lon.value = ''; lon.onchange?.();
        expect(p.motionSegments[0].eulerPole.position).toEqual([-30, 45]);
        expect(ui.host.pushState).toHaveBeenCalledOnce();
    });

    it('ignores edits once the event plate is gone', () => {
        const p = richPlate('A');
        const ui = setup([p]);
        ui.timeline.render(p);
        const [time] = expand(ui, 'Motion #1');
        ui.state.world.plates = [];
        change(time, '3');
        expect(ui.host.pushState).not.toHaveBeenCalled();
    });

    it('deletes a root plate through its birth event and leaves cancel inert', () => {
        const p = richPlate('A');
        const ui = setup([p]);
        ui.timeline.render(p);
        const dialog = confirmDelete(ui, 'Plate Formed');
        expect(dialog.buttons[0].subtext).toBe('Undo can restore this change.');
        dialog.buttons[1].onClick();
        expect(ui.host.deletePlates).not.toHaveBeenCalled();
        dialog.buttons[0].onClick();
        expect(ui.host.deletePlates).toHaveBeenCalledWith(['A']);
        expect(ui.host.setTime).not.toHaveBeenCalled();
    });

    it('deletes a shape stage', () => {
        const p = richPlate('A', { geometryStages: [stage(0), stage(5)] });
        const ui = setup([p]);
        ui.timeline.render(p);
        confirmDelete(ui, 'Shape Edit').buttons[0].onClick();
        expect(p.geometryStages.map(s => s.time)).toEqual([0]);
        expect(ui.host.updateUI).toHaveBeenCalledOnce();
    });

    it('deletes a legacy split, clearing the parent death and removing children', () => {
        const parent = richPlate('P', { events: [{ id: 'split', time: 5, type: 'split', data: null }] });
        const child = richPlate('C', { birthTime: 5, parentPlateId: 'P' });
        const other = richPlate('O', { birthTime: 9, parentPlateId: 'P' });
        const ui = setup([parent, child, other]);
        ui.timeline.render(parent);
        const dialog = confirmDelete(ui, 'Plate Split');
        expect(dialog.buttons[0].subtext).toMatch(/Restore the ancestors/);
        dialog.buttons[0].onClick();
        expect(parent.events).toEqual([]);
        expect(ui.host.deletePlates).toHaveBeenCalledWith(['C']);
    });

    it('deletes a lifecycle split by removing the successors', () => {
        const parent = richPlate('P', { deathTime: 5, events: [{ id: 'split', time: 5, type: 'split', data: null }] });
        const child = richPlate('C', { birthTime: 5, parentPlateId: 'P', geometryStages: [stage(5)] });
        const ui = setup([parent, child]);
        ui.timeline.render(parent);
        confirmDelete(ui, 'Plate Split').buttons[0].onClick();
        expect(ui.host.deletePlates).toHaveBeenCalledWith(['C']);
        expect(ui.host.setTime).toHaveBeenCalledOnce();
    });

    it('deleting the legacy split clears a matching parent death time', () => {
        const parent = richPlate('P', { deathTime: 5, events: [{ id: 'split', time: 5, type: 'split', data: null }] });
        const ui = setup([parent]);
        ui.timeline.render(parent);
        confirmDelete(ui, 'Plate Split').buttons[0].onClick();
        expect(parent.deathTime).toBeNull();
        expect(ui.host.deletePlates).toHaveBeenCalledWith([]);
    });
});

describe('large project history rendering', () => {
    it('bounds world history after clearing selection and creates no collapsed editors', () => {
        const plates = Array.from({ length: 200 }, (_, i) => plate(`plate-${i}`, 100));
        const ui = setup(plates);
        ui.timeline.render(plates[0]);
        ui.timeline.render(null);

        expect(ui.rows()).toHaveLength(50);
        expect(ui.inputs()).toHaveLength(0);
        expect(ui.status()).toBe('1–50 of 20200');
        expect(ui.button('Previous').disabled).toBe(true);
        ui.button('Next').click();
        expect(ui.rows()).toHaveLength(50);
        expect(ui.status()).toBe('51–100 of 20200');
    });

    it('keeps every event reachable, preserves the page on refresh, and resets on selection change', () => {
        const first = plate('first', 104), second = plate('second', 2);
        const ui = setup([first, second]);
        ui.timeline.render(first);
        const seen = new Set<string>();
        for (let page = 0; page < 3; page++) {
            for (const row of ui.rows()) seen.add(row.all(node => node.className === 'timeline-label')[0].textContent);
            if (page < 2) ui.button('Next').click();
        }
        expect(seen.size).toBe(105);
        expect(ui.rows()).toHaveLength(5);
        expect(ui.button('Next').disabled).toBe(true);
        ui.timeline.render({ ...first });
        expect(ui.status()).toBe('101–105 of 105');
        first.motionSegments = first.motionSegments.slice(0, 53);
        ui.timeline.render(first);
        expect(ui.status()).toBe('51–54 of 54');
        ui.timeline.render(second);
        expect(ui.rows()).toHaveLength(3);
        ui.timeline.render(first);
        expect(ui.status()).toBe('1–50 of 54');
    });

    it('creates an editor only when expanded and edits the correct segment on a later page', () => {
        const target = plate('selected', 104);
        const ui = setup([target]);
        ui.timeline.render(target);
        ui.button('Next').click();
        const header = ui.rows()[0].children[0];
        header.click();
        expect(ui.inputs()).toHaveLength(4);
        const rate = ui.inputs()[1];
        header.click();
        header.click();
        expect(ui.inputs()).toHaveLength(4);
        expect(ui.inputs()[1]).toBe(rate);
        rate.value = '1.25';
        rate.onchange?.();
        expect(target.motionSegments[49].eulerPole.rate).toBe(1.25);
        expect(target.motionSegments[48].eulerPole.rate).toBe(0.5);
        expect(ui.host.pushState).toHaveBeenCalledOnce();
        expect(ui.host.setTime).toHaveBeenCalledWith(0);
        expect(ui.host.updateUI).toHaveBeenCalledOnce();
    });

    it('deletes the chosen event from a later page without opening its editor', () => {
        const target = plate('selected', 104);
        const ui = setup([target]);
        ui.timeline.render(target);
        ui.button('Next').click();
        ui.rows()[0].all(node => node.tagName === 'BUTTON')[0].click();
        expect(ui.inputs()).toHaveLength(0);
        const dialog = vi.mocked(ui.host.showModal).mock.calls[0][0];
        dialog.buttons[0].onClick();
        expect(target.motionSegments).toHaveLength(103);
        expect(target.motionSegments.some(segment => segment.time === 49)).toBe(false);
        expect(ui.host.pushState).toHaveBeenCalledOnce();
    });
});
