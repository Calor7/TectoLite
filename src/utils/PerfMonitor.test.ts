import { afterEach, describe, expect, it, vi } from 'vitest';

type Monitor = typeof import('./PerfMonitor')['perfMonitor'];

let clock = 0;

async function loadMonitor(options: { search?: string; storage?: string | null | 'throw'; withDocument?: boolean } = {}) {
    vi.resetModules();
    if (options.search !== undefined) vi.stubGlobal('window', { location: { search: options.search } });
    if (options.storage !== undefined) {
        vi.stubGlobal('localStorage', {
            getItem: () => {
                if (options.storage === 'throw') throw new Error('denied');
                return options.storage;
            },
        });
    }
    const appended: Array<{ id: string; textContent: string; style: { cssText: string } }> = [];
    if (options.withDocument) {
        vi.stubGlobal('document', {
            createElement: () => ({ id: '', textContent: '', style: { cssText: '' } }),
            body: { appendChild: (el: (typeof appended)[number]) => appended.push(el) },
        });
    }
    clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { perfMonitor } = await import('./PerfMonitor');
    return { monitor: perfMonitor as Monitor, appended };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('PerfMonitor', () => {
    it('is disabled by default and every method is a no-op', async () => {
        const { monitor } = await loadMonitor({ storage: null });
        expect(monitor.isEnabled()).toBe(false);
        expect(monitor.getBenchmarkScale()).toBeNull();
        vi.mocked(performance.now).mockClear(); // the runner itself samples the clock while importing
        monitor.beginFrame();
        expect(monitor.beginPhase('sim')).toBeNull();
        monitor.endPhase({ phase: 'sim', startedAt: 0 });
        monitor.setCounts(1, 2);
        monitor.endFrame();
        expect(performance.now).not.toHaveBeenCalled();
    });

    it('treats unreadable localStorage as disabled', async () => {
        const { monitor } = await loadMonitor({ storage: 'throw' });
        expect(monitor.isEnabled()).toBe(false);
    });

    it('enables from localStorage without a benchmark scale', async () => {
        const { monitor } = await loadMonitor({ storage: '1' });
        expect(monitor.isEnabled()).toBe(true);
        expect(monitor.getBenchmarkScale()).toBeNull();
        // Without a document no overlay is created, but frames are still recorded safely.
        monitor.beginFrame();
        clock += 300;
        expect(() => monitor.endFrame()).not.toThrow();
    });

    it.each([
        ['?perf=bench3', 3],
        ['?perf=bench1', 1],
        ['?perf', null],
    ])('parses %s into benchmark scale %s', async (search, scale) => {
        const { monitor } = await loadMonitor({ search });
        expect(monitor.isEnabled()).toBe(true);
        expect(monitor.getBenchmarkScale()).toBe(scale);
    });

    it('records frame and phase timings into a throttled overlay', async () => {
        const { monitor, appended } = await loadMonitor({ search: '?perf=1', withDocument: true });

        monitor.endFrame(); // no frame started: ignored
        expect(appended).toHaveLength(0);

        monitor.setCounts(12, 340);
        monitor.beginFrame();
        const sim = monitor.beginPhase('sim');
        clock += 4;
        monitor.endPhase(sim);
        monitor.endPhase(null);
        const render = monitor.beginPhase('render');
        clock += 6;
        monitor.endPhase(render);
        monitor.endFrame();

        expect(appended).toHaveLength(1);
        const overlay = appended[0];
        expect(overlay.id).toBe('perf-monitor');
        expect(overlay.style.cssText).toContain('position:fixed');
        expect(overlay.textContent).toBe([
            'frame avg 10.0 ms  p95 10.0 ms',
            'sim 4.0  derive 0.0  render 6.0 ms',
            'plates 12  rings 340',
        ].join('\n'));

        // Within 250 ms the overlay is not refreshed.
        monitor.beginFrame();
        clock += 30;
        monitor.endFrame();
        expect(overlay.textContent).toContain('frame avg 10.0');

        // After the throttle window it refreshes and reuses the same element.
        clock += 300;
        monitor.beginFrame();
        clock += 20;
        monitor.endFrame();
        expect(appended).toHaveLength(1);
        expect(overlay.textContent).toContain('frame avg 20.0 ms  p95 30.0 ms');
        expect(overlay.textContent).toContain('sim 0.0  derive 0.0  render 0.0 ms');
    });

    it('keeps only the most recent 120 frames', async () => {
        const { monitor, appended } = await loadMonitor({ search: '?perf=1', withDocument: true });
        for (let i = 0; i < 130; i++) {
            monitor.beginFrame();
            clock += i < 10 ? 1000 : 1;
            monitor.endFrame();
        }
        clock += 1000;
        monitor.beginFrame();
        clock += 1;
        monitor.endFrame();
        // All 1000 ms frames have been evicted from the 120-sample window.
        expect(appended[0].textContent).toContain('frame avg 1.0 ms  p95 1.0 ms');
    });
});
