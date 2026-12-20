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
