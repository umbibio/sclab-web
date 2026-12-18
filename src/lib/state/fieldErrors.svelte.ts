// Field errors of typed range values (an embedding coordinate typed outside its axis: "UMAP 1 runs from −8.2 to 12.4"),
// by field key: a Select card's ("select:<column>") or a Keep / Drop slot's ("kd:<step>:<column>"). Shown under the
// fields; the value is not applied. Reactive so the card and the slot show it, and a test can set and read it.

class FieldErrors {
  private errs = $state<Record<string, string>>({});

  get(key: string): string {
    return this.errs[key] ?? '';
  }

  /** Set the error of a field ('' clears it). */
  set(key: string, message: string) {
    if ((this.errs[key] ?? '') === message) return;
    const next = { ...this.errs };
    if (message) next[key] = message;
    else delete next[key];
    this.errs = next;
  }
}

export const fieldErrors = new FieldErrors();
