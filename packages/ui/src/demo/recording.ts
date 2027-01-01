import type {
  GetEventListItemDTO,
  GetEventsResponseDTO,
  GetFirstEventResponseDTO,
} from 'shared';

/** What `record-demo` saved from the real server. */
export interface Recording {
  /** The moment it was made, which the demo's clock starts from. */
  now: string;
  /** The zone its days are counted in. */
  timezone: string;
  detailsPerFile: number;
  /** The litter box page's windows, saved by how many of them ago they ended. */
  trendWindow: { days: number; count: number };
  answers: Record<string, unknown>;
}

export interface DemoAnswer {
  status: number;
  data: unknown;
}

export interface DemoFiles {
  recording: () => Promise<Recording>;
  events: () => Promise<GetEventListItemDTO[]>;
  /** One file of event details, by event id. */
  details: (file: number) => Promise<Record<string, unknown>>;
}

const DAY_MS = 86_400_000;

const notFound = (path: string): DemoAnswer => ({
  status: 404,
  data: { statusCode: 404, error: 'Not Found', message: `No ${path} here` },
});

/** What the server would have said to `GET path`, from the recording. */
export async function answerGet(
  files: DemoFiles,
  path: string,
  params: Readonly<Record<string, unknown>>,
): Promise<DemoAnswer> {
  if (path === '/events') {
    return { status: 200, data: listEvents(await files.events(), params) };
  }
  if (path === '/events/first') {
    return { status: 200, data: firstEvent(await files.events(), params) };
  }
  if (/^\/events\/\d+\/media$/.test(path)) return { status: 200, data: [] };

  const { answers, detailsPerFile, now, trendWindow } = await files.recording();
  const event = /^\/events\/(\d+)$/.exec(path)?.[1];
  if (event !== undefined) {
    const saved = await files.details(
      Math.floor(Number(event) / detailsPerFile),
    );
    return event in saved
      ? { status: 200, data: saved[event] }
      : notFound(path);
  }

  const key = path.startsWith('/events/litterbox-trends/')
    ? `${path}?window=${windowsAgo(params.endTime, now, trendWindow)}`
    : path + query(params);
  return key in answers ? { status: 200, data: answers[key] } : notFound(key);
}

/**
 * Which saved window a page asks for. Counted rather than matched, since a page
 * asks in the reader's own time zone until the settings have loaded.
 */
function windowsAgo(
  endTime: unknown,
  now: string,
  { days, count }: Recording['trendWindow'],
): number {
  const agoMs = Date.parse(now) - Date.parse(String(endTime));
  const windows = Math.round(agoMs / DAY_MS / days);
  return Math.min(count - 1, Math.max(0, windows));
}

/** The address less the time zone, as the recording is always in one. */
function query(params: Readonly<Record<string, unknown>>): string {
  const pairs = Object.entries(params)
    .filter(([name, value]) => name !== 'timezone' && value != null)
    .map(([name, value]) => `${name}=${String(value)}`)
    .sort();
  return pairs.length > 0 ? `?${pairs.join('&')}` : '';
}

/** `GET /events` over the saved events, newest first, as the server filters them. */
export function listEvents(
  events: readonly GetEventListItemDTO[],
  params: Readonly<Record<string, unknown>>,
): GetEventsResponseDTO {
  const { limit: asked, offset: skipped } = params;
  const limit = typeof asked === 'number' ? asked : 100;
  const offset = typeof skipped === 'number' ? skipped : 0;
  const matching = matchingEvents(events, params);
  const data = matching.slice(offset, offset + limit);
  return {
    data,
    total: matching.length,
    limit,
    offset,
    hasMore: offset + data.length < matching.length,
  };
}

/** `GET /events/first` over the saved events. */
export function firstEvent(
  events: readonly GetEventListItemDTO[],
  params: Readonly<Record<string, unknown>>,
): GetFirstEventResponseDTO {
  const matching = matchingEvents(events, params);
  const first = params.order === 'asc' ? matching.at(-1) : matching.at(0);
  return { timestamp: first?.timestamp ?? null };
}

function matchingEvents(
  events: readonly GetEventListItemDTO[],
  params: Readonly<Record<string, unknown>>,
): GetEventListItemDTO[] {
  const { startTime, endTime } = params;
  const isWanted = (name: string, value: unknown) =>
    params[name] === undefined || params[name] === value;

  return events.filter(
    (event) =>
      (params.includeChildren === true || event.parent_event_id == null) &&
      (isWanted('pet_id', event.pet_id) ||
        (params.needs_attention === true && event.caused_by === 'unknown')) &&
      isWanted('needs_attention', event.attention.length > 0) &&
      isWanted('device_id', event.device_id) &&
      isWanted('human_reviewed', event.human_reviewed) &&
      isWanted('scale_movement', isMovement(event)) &&
      isWanted('eventType', event.data.type) &&
      (startTime === undefined ||
        Date.parse(event.timestamp) >= Date.parse(String(startTime))) &&
      (endTime === undefined ||
        Date.parse(event.timestamp) <= Date.parse(String(endTime))),
  );
}

function isMovement({ caused_by, data }: GetEventListItemDTO): boolean {
  return (
    caused_by === 'unknown' &&
    data.type === 'litterbox_use' &&
    data.elimination_type === 'no_elimination' &&
    data.below_cat_weight === true
  );
}
