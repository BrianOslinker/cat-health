const SOURCE_URL = import.meta.env.VITE_DEMO_SOURCE_URL;
const SHOWN_MS = 4000;

let banner: HTMLElement | undefined;
let calmAgain: ReturnType<typeof setTimeout> | undefined;

/** Says above the app that nothing in it is real, and where its source is. */
export function showBanner(): void {
  banner = document.createElement('aside');
  banner.className = 'demo-banner';
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  text.textContent = "Demo, made-up cats. Changes aren't saved.";
  banner.append(text);
  if (SOURCE_URL) {
    const link = document.createElement('a');
    link.href = SOURCE_URL;
    link.textContent = 'Source code';
    banner.append(link);
  }
  document.body.prepend(banner);
}

/** Draws the eye to the banner when something was not saved. */
export function tellNotSaved(): void {
  banner?.classList.add('is-told');
  clearTimeout(calmAgain);
  calmAgain = setTimeout(() => banner?.classList.remove('is-told'), SHOWN_MS);
}
