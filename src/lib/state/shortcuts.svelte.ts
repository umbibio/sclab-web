// The keyboard shortcuts dialog (util/shortcuts.ts holds the list): opened by "?", the Ctrl K catalog's "Keyboard
// shortcuts" and the rail's keyboard icon (openShortcuts).

class ShortcutsDialog {
  open = $state(false);
  /** the dialog's filter */
  query = $state('');

  show() {
    this.query = '';
    this.open = true;
  }

  close() {
    this.open = false;
  }
}

export const shortcutsDialog = new ShortcutsDialog();

/** Open the keyboard shortcuts dialog (the rail's keyboard icon, the catalog item, "?"). */
export const openShortcuts = (): void => shortcutsDialog.show();

/** Settings › Keyboard "Single-key shortcuts" (WCAG 2.1.4; specs/control-shortcuts.md): on by default; off, the plain
 *  letter keys ("C", "I" and the reserved ones, util/shortcuts.ts RESERVED_KEYS) do nothing. "/", "?" and "[ ]" stay.
 *  Kept in browser storage (`sclab.singleKeys.off`), as Settings › General's "Show tips". */
export const SINGLE_KEYS_OFF = 'sclab.singleKeys.off';

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

class KeyPrefs {
  single = $state(true);

  constructor() {
    this.loadStored();
  }

  /** Read the stored choice again (start, tests). */
  loadStored() {
    this.single = store()?.getItem(SINGLE_KEYS_OFF) !== '1';
  }

  setSingle(on: boolean) {
    this.single = on;
    const s = store();
    if (on) s?.removeItem(SINGLE_KEYS_OFF);
    else s?.setItem(SINGLE_KEYS_OFF, '1');
  }
}

export const keyPrefs = new KeyPrefs();
