// The plot toolbar's selection mode (Replace / Add / Remove / Overlap, plot/selKeys SEL_MODES): the op the next
// selection action takes when no modifier is held (a 2D drag, a 1D range, a group label or a legend click), then back to
// Replace. Shared by the plots (one mode, whichever toolbar set it); modifier keys still override it.
import type { SelOp } from '../plot/select';

class SelMode {
  mode = $state<SelOp>('set');

  set(op: SelOp) {
    this.mode = op;
  }

  /** a selection action took the mode: back to Replace */
  done() {
    this.mode = 'set';
  }
}

export const selMode = new SelMode();
