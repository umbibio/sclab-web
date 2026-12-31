// Settings › General "Install app" (an installable app: public/manifest.webmanifest, no offline caching). The row shows
// once the browser has offered an install (`beforeinstallprompt`, Chrome and Edge) and the app isn't running installed.
// An offer is good for one prompt: after it, the row waits for the browser to offer again. No banner: the offer's own
// default is prevented. init() runs at app start (main.ts), before the browser can fire the event.

export const INSTALL_TEXT = {
  label: 'Install app',
  button: 'Install…',
  help: 'Opens in its own window · still needs a connection',
} as const;

export interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

class InstallState {
  #offer = $state.raw<InstallPromptEvent | null>(null);
  #standalone = $state(false);

  /** whether Settings › General has the row */
  get offered(): boolean {
    return this.#offer !== null && !this.#standalone;
  }

  init(win: Window) {
    const mode = win.matchMedia('(display-mode: standalone)');
    this.#standalone = mode.matches;
    mode.addEventListener('change', (e) => (this.#standalone = e.matches));
    win.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.#offer = e as InstallPromptEvent;
    });
    win.addEventListener('appinstalled', () => (this.#offer = null));
  }

  async prompt() {
    const offer = this.#offer;
    if (!offer) return;
    this.#offer = null;
    await offer.prompt();
  }
}

export const install = new InstallState();
