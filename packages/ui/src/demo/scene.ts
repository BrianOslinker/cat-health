/** The recordings to choose from, first the one a visitor meets. */
export const SCENES = {
  health: 'Health changes',
  scale: 'Unsteady scale',
  well: 'Nothing wrong',
} as const;

export type Scene = keyof typeof SCENES;

const KEY = 'demo-scene';

const isScene = (name: string | null): name is Scene =>
  name !== null && Object.hasOwn(SCENES, name);

/**
 * The scene to show: the one a link names with `?scene=`, or the last one
 * chosen in this tab. The name then leaves the address, which the app's own
 * links would drop it from anyway.
 */
export function openScene(): Scene {
  const url = new URL(window.location.href);
  const asked = url.searchParams.get('scene');
  if (asked !== null) {
    url.searchParams.delete('scene');
    window.history.replaceState(window.history.state, '', url);
  }
  if (isScene(asked)) sessionStorage.setItem(KEY, asked);
  const kept = sessionStorage.getItem(KEY);
  return isScene(kept) ? kept : 'health';
}

/** Starts again in another scene, on the same page. */
export function changeScene(scene: string): void {
  sessionStorage.setItem(KEY, scene);
  const url = new URL(window.location.href);
  /* An event of this scene is another one, or none, in the next. */
  url.searchParams.delete('event');
  window.history.replaceState(null, '', url);
  window.location.reload();
}
