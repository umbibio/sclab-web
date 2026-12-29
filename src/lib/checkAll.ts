// "All · None" of a checkbox group (ParamField's multi-choice chips, CheckGroups' headings) and its "3 of 12" count.
// Strings: docs/contracts/wording.md.
import { GS_TEXT } from './geneSetSteps';

/** the buttons and the count show from this many options */
export const CHECK_ALL_FROM = 4;

export const CHECK_ALL_TEXT = {
  all: 'All',
  none: 'None',
  selectAll: (label: string) => `Select all ${label}`,
  clear: (label: string) => `Clear ${label}`,
  count: GS_TEXT.of,
};

export interface CheckState {
  on: boolean;
  disabled?: boolean;
}

/** All (`on`) or None would change something: an enabled option isn't there yet */
export const canSetAll = (checks: CheckState[], on: boolean): boolean => checks.some((c) => !c.disabled && c.on !== on);

/** each option's state after All (`on`) or None, in option order: the disabled ones keep theirs */
export const setAll = (checks: CheckState[], on: boolean): boolean[] => checks.map((c) => (c.disabled ? c.on : on));

/** a click on All or None: a button shown off stays focusable (aria-disabled), so its click does nothing */
export function pressAll(checks: CheckState[], on: boolean, onset: (on: boolean) => void): void {
  if (canSetAll(checks, on)) onset(on);
}
