import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios';

import apiClient from '@/api/apiClient';

import { showBanner, tellNotSaved } from './banner.ts';
import { liveIn, startClockAt } from './clock.ts';
import {
  answerGet,
  type DemoAnswer,
  type DemoFiles,
  type Recording,
} from './recording.ts';
import { openScene } from './scene.ts';

import './demo-banner.css';

/* The entry point of the demo build: the app, answered from a recording. */

const scene = openScene();

async function load<T>(name: string): Promise<T> {
  const response = await fetch(`recording/${scene}/${name}`);
  if (!response.ok) throw new Error(`No ${name}: ${response.status}`);
  return response.json();
}

function once<Key, Value>(read: (key: Key) => Promise<Value>) {
  const kept = new Map<Key, Promise<Value>>();
  return (key: Key): Promise<Value> => {
    const answer = kept.get(key) ?? read(key);
    kept.set(key, answer);
    return answer;
  };
}

const recording = await load<Recording>('answers.json');
const readEvents = once((name: string) =>
  load<Awaited<ReturnType<DemoFiles['events']>>>(name),
);
const files: DemoFiles = {
  recording: async () => recording,
  events: () => readEvents('events.json'),
  details: once((file: number) => load(`details/${file}.json`)),
};

/** Language and formats can be tried, for as long as the page stays open. */
function changeSettings(body: unknown): DemoAnswer {
  const change = typeof body === 'string' ? JSON.parse(body) : {};
  const settings = {
    ...Object(recording.answers['/settings']),
    ...change,
    /* Every answer was recorded in this one. */
    timezone: recording.timezone,
  };
  recording.answers['/settings'] = settings;
  return { status: 200, data: settings };
}

const NOT_SAVED: DemoAnswer = {
  status: 403,
  data: {
    statusCode: 403,
    error: 'Forbidden',
    message: 'This is a demo, so changes are not saved.',
  },
};

const demoAdapter: AxiosAdapter = async (config) => {
  const path = `/${(config.url ?? '').replace(/^\//, '')}`;
  const method = (config.method ?? 'get').toLowerCase();
  let answer: DemoAnswer;
  if (method === 'get') {
    answer = await answerGet(files, path, config.params ?? {});
    if (answer.status === 404)
      console.warn(`Not recorded: ${path}`, config.params);
  } else if (method === 'patch' && path === '/settings') {
    answer = changeSettings(config.data);
  } else {
    answer = NOT_SAVED;
    tellNotSaved();
  }

  const response = {
    ...answer,
    statusText: '',
    headers: new AxiosHeaders(),
    config,
  };
  if (answer.status < 400) return response;
  throw new AxiosError(
    `Request failed with status code ${answer.status}`,
    AxiosError.ERR_BAD_REQUEST,
    config,
    null,
    response,
  );
};

apiClient.defaults.adapter = demoAdapter;
startClockAt(new Date(recording.now));
liveIn(recording.timezone);
showBanner(scene);
/* Last, as the app reads the time and the server as soon as it loads. */
await import('../main.tsx');
