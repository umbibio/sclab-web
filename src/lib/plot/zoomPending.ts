/** A memo key for a zoom set before the tab's data is known (a restored view): the plot adopts it when it draws. In a
 *  module of its own so Scatter3D.svelte needs no app state (the embed draws 3D with it). */
export const ZOOM_PENDING = '@pending';
