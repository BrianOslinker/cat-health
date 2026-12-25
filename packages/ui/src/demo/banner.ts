import { changeScene, SCENES, type Scene } from './scene.ts';

const LINKS = [
  ['Guide', import.meta.env.VITE_DEMO_GUIDE_URL],
  ['Source', import.meta.env.VITE_DEMO_SOURCE_URL],
] as const;
const SHOWN_MS = 4000;

let banner: HTMLElement | undefined;
let text: HTMLElement | undefined;
let calmAgain: ReturnType<typeof setTimeout> | undefined;

/** Says above the app that nothing in it is real, what it shows, and where to read more. */
export function showBanner(scene: Scene): void {
  banner = document.createElement('aside');
  banner.className = 'demo-banner';
  text = document.createElement('span');
  text.setAttribute('role', 'status');
  sayDemo();
  banner.append(text, sceneMenu(scene));
  for (const [name, url] of LINKS) {
    if (!url) continue;
    const link = document.createElement('a');
    link.href = url;
    link.textContent = name;
    banner.append(link);
  }
  document.body.prepend(banner);
}

function sayDemo(): void {
  const name = document.createElement('strong');
  name.textContent = 'Demo';
  text?.replaceChildren(name, ', made-up cats. Nothing is saved.');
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

/** Says so when something was not saved, in front of any dialog that asked. */
export function tellNotSaved(): void {
  banner?.classList.add('is-told');
  text?.replaceChildren('Not saved: this is a demo.');
  clearTimeout(calmAgain);
  calmAgain = setTimeout(() => {
    banner?.classList.remove('is-told');
    sayDemo();
  }, SHOWN_MS);
}
