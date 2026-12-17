# Milestones to 1.0

Checklists, no dates. Versioning rules: [VERSIONING.md](VERSIONING.md).

## M1 · Feature freeze → 1.0.0-beta.1

Nothing new for 1.0 after this; the rest is fixes and polish.

In 1.0:
- [x] Standard workflow, 1D/2D/3D plots, Genes tab, selection, DE, Guided Pseudotime, Attach Metadata
- [x] Workflows and plugins (steps, workflows, result views, presets, dataset readers)
- [x] S3 (browse, credentials, save), server backend and setup commands
- [x] View links
- [ ] Example datasets (built; each example ships once the maintainer approves it)
- [ ] URL arguments: `?open=` (any https URL, after a confirm), `?server=` (listed hosts connect, others warn), embed (listed sites only)
- [ ] Published dataset viewer (a view-only app for datasets published with an article)
- [ ] Preview features switch (Settings › Preview features)

Formats frozen and versioned, each with a migration rule:
- [ ] History entries and the `uns["sclab"]` layout the app writes
- [ ] Workflow files
- [ ] View links (v1), URL arguments, demo.json
- [ ] The app ↔ `sclab_web` server protocol

sclab side (tracked in sclab):
- [ ] Public API frozen for the 0.x line sclab-web 1.0 supports; plugin entry points documented
- [ ] sclab-web uses no private sclab internals (replay, install reasons, session refresh)

## M2 · Hardening (beta)

- [ ] Supported: Chrome, Firefox, Safari; servers on Linux and macOS (Windows best effort); Python 3.11–3.13
- [ ] Performance budgets with a benchmark script (e.g. 50k cells in the browser, 200k on a server)
- [ ] Results checked against scanpy on public datasets, with stated tolerances
- [ ] Files saved by dev and beta versions open, or say why not
- [ ] Accessibility and wording pass; every form field named
- [ ] Security review: tokens, S3 secrets, URL arguments, embed
- [ ] Docs: user guide, server setup guide, plugin authoring guide
- [ ] CHANGELOG.md started

## M3 · Release candidate → 1.0.0-rc.1

- [ ] No open high-severity bugs for two weeks of real use
- [ ] sclab-web on PyPI; the hosted app at its stable address, versioned addresses kept
- [ ] CITATION.cff and an archived DOI

## M4 · 1.0.0

- [ ] Tagged with the supported sclab range; semver from here on
