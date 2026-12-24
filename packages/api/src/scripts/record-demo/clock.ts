/** The moment every demo is recorded at, so two recordings come out alike. */
export const DEMO_NOW = new Date('2026-12-23T19:40:00.000Z');
export const DEMO_TIMEZONE = 'Europe/London';

/**
 * Sets this process's clock to `now` and lets it run on from there. Imported
 * for its effect before anything reads the time.
 */
function setClock(now: Date): void {
  const RealDate = Date;
  const offsetMs = now.getTime() - RealDate.now();
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args: unknown[], newTarget) =>
      Reflect.construct(
        target,
        args.length === 0 ? [target.now() + offsetMs] : args,
        newTarget,
      ),
    get: (target, key, receiver) =>
      key === 'now'
        ? () => target.now() + offsetMs
        : Reflect.get(target, key, receiver),
  });
}

process.env.TZ = DEMO_TIMEZONE;
setClock(DEMO_NOW);
