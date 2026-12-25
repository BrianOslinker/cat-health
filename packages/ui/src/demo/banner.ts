import { changeScene, SCENES, type Scene } from './scene.ts';

const SOURCE_URL = import.meta.env.VITE_DEMO_SOURCE_URL;
const SHOWN_MS = 4000;

let banner: HTMLElement | undefined;
let calmAgain: ReturnType<typeof setTimeout> | undefined;

/** Says above the app that nothing in it is real, what it shows, and where its source is. */
export function showBanner(scene: Scene): void {
  banner = document.createElement('aside');
  banner.className = 'demo-banner';
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  const name = document.createElement('strong');
  name.textContent = 'Demo';
  text.append(name, ", made-up cats. Changes aren't saved.");
  banner.append(text, sceneMenu(scene));
  if (SOURCE_URL) {
    const link = document.createElement('a');
    link.href = SOURCE_URL;
    link.textContent = 'Source code';
    banner.append(link);
  }
  document.body.prepend(banner);
}

function sceneMenu(scene: Scene): HTMLElement {
  const menu = document.createElement('select');
  menu.append(
    ...Object.entries(SCENES).map(
      ([value, name]) => new Option(name, value, false, value === scene),
    ),
  );
  menu.addEventListener('change', () => changeScene(menu.value));
  const label = document.createElement('label');
  label.append('Try another scene: ', menu);
  return label;
}

/** Draws the eye to the banner when something was not saved. */
export function tellNotSaved(): void {
  banner?.classList.add('is-told');
  clearTimeout(calmAgain);
  calmAgain = setTimeout(() => banner?.classList.remove('is-told'), SHOWN_MS);
}
