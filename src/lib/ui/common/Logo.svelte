<!-- sclab mark and word, as on the Boot, Picker and TopBar boards. -->
<div class="logo">
  <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="6" cy="7" r="2.6" class="a" />
    <circle cx="15" cy="5.5" r="2" class="r" />
    <circle cx="11" cy="14" r="3.2" class="o" />
    <circle cx="4.5" cy="16.5" r="1.6" class="a" />
    <circle cx="17.5" cy="15.5" r="1.8" class="r" />
  </svg>
  <span>sclab</span>
</div>

<style>
  .logo {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  span {
    font-weight: var(--sc-fw-semibold);
    font-size: var(--sc-fs-lg);
    letter-spacing: var(--sc-tracking-tight);
  }
  /* mark, mark-2 and mark-3 default to accent, run and ok; a theme can recolour them (Indigo + apricot: gold) */
  .a {
    fill: var(--sc-top-mark, var(--sc-top-accent));
  }
  .r {
    fill: var(--sc-top-mark-2, var(--sc-top-run));
  }
  .o {
    fill: var(--sc-top-mark-3, var(--sc-top-ok));
  }
</style>
