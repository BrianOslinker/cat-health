/** Sets the page's clock to `now` and lets it run on from there. */
export function startClockAt(now: Date): void {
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

/**
 * Makes `timezone` the reader's own. Pages count days in it until the settings
 * have loaded, and "today" there may be another day than in the recording.
 */
export function liveIn(timezone: string): void {
  const { prototype } = Intl.DateTimeFormat;
  const real = prototype.resolvedOptions;
  const own = real.call(new Intl.DateTimeFormat()).timeZone;
  prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
    const options = real.call(this);
    return options.timeZone === own
      ? { ...options, timeZone: timezone }
      : options;
  };
}
