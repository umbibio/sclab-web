# Versioning and releases

sclab-web follows [semantic versioning](https://semver.org) from 1.0.0 on. Until then, development builds are
`0.1.0-dev.N`, then `1.0.0-beta.N` and `1.0.0-rc.N`. sclab, the analysis library, keeps its own 0.x versions
(see its repository).

## What a version number promises

sclab-web is an app, so its contract is what users keep:

- saved datasets and their History (the `uns["sclab"]` layout the app writes);
- view links and URL arguments;
- workflow files;
- the server side: the `sclab_web` Python package and the sclab versions it supports;
- the plugin UI contract (result views, plot presets, readers).

| Bump | When |
|---|---|
| **Major** | Something in that list breaks (a file, link or workflow from an earlier 1.x no longer opens or means something else), or a supported browser or backend is dropped |
| **Minor** | A completed **feature set** turns on: a new user-facing capability (a tab, a step's UI, a data source, a URL argument, a backend mode), or a new sclab minor range |
| **Patch** | Fixes, wording, layout and design tweaks, speed, hidden preview work, a new example dataset |

A minor version names one feature set (e.g. "Sharing": view links, example datasets, opening a URL, connecting a
server), not each piece of it.

## Preview features

Work on the next feature set merges to main as it lands and ships in patch releases, switched off. Settings › Preview
features turns it on for those who want to try it. The minor release that completes the set turns it on for everyone
and removes its switch. Preview features carry no compatibility promise.

### Registering a preview feature

The registry is `PREVIEW_FEATURES` in `src/lib/state/preview.svelte.ts`. A feature adds one entry:

```ts
{ id: 'my-feature', name: 'My feature', description: 'What it does, in one line', needsReload: false }
```

- `id`: stable, what the code asks for and what the browser stores (localStorage `sclab-web:preview`);
- `name`, `description`: the row in Settings › Preview features (a short name; a one-line description, house wording);
- `needsReload`: the feature is read once at startup. Its switch then shows "Reload to apply" once changed, and
  `enabled()` keeps the value the page loaded with until the reload.

The code asks `preview.enabled('<id>')` wherever the feature shows or runs (an unregistered id is off). The minor
release that completes the set removes the entry and the checks, and the feature is simply on.

### The Preview tag

Wherever a preview feature shows (a panel header, History rows, picker entries, a step in the catalog), place
`<PreviewTag />` (`src/lib/ui/common/PreviewTag.svelte`) right after that thing's name, inside the same row: a small
outline tag "Preview" with the tooltip "Preview feature · can change". Only where the feature itself shows, and only
while `preview.enabled(id)`; never on the switch's own row in Settings.

## sclab versions

Each sclab-web minor supports one sclab minor range (e.g. `sclab>=0.6,<0.7`), stated in its release notes and enforced
by the server setup and the kernel check. In the browser, the app ships its own pinned sclab.

sclab while 0.x: a minor (0.MINOR) brings a feature set or a breaking change; a patch is always safe to take. A default
that changes results comes in a minor with a release note; History records the old value, so earlier analyses replay
the same.

## Support

- The latest minor gets every fix.
- Older minors get critical fixes (data loss, security, wrong results) for one year after their successor's release.
- Deprecations warn for two minor releases before removal.

## Release notes

Each release has an entry in CHANGELOG.md and notes on its tag: what's new, what's fixed, the supported sclab range,
and anything deprecated.
