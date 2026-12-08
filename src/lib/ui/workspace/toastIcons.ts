// Status icon and color per message kind: shared by the toast stack and the bell's list.
import type { ToastKind } from '../../state/toasts.svelte';
import type { IconName } from '../icons';

export const TOAST_ICON: Record<ToastKind, [IconName, string]> = {
  info: ['info', 'var(--sc-muted)'],
  success: ['circle-check', 'var(--sc-ok)'],
  warning: ['triangle-alert', 'var(--sc-warn)'],
  error: ['circle-x', 'var(--sc-danger)'],
};
