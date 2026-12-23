# Releasing

Nothing is published yet and the repository is still private. `package.json` no longer says
`"private": true`, but publishing is locked: `npm publish` stops unless you set
`AGENTICDONE_ALLOW_PUBLISH=yes` (see `scripts/prepublish-guard.mjs`). This page is the plan for when that changes.

## Cut a version (still private)

1. `npm run check` (typecheck, tests, build) must pass.
2. Move the `[Unreleased]` notes in `CHANGELOG.md` under a new version heading with today's date.
3. Set `version` in `package.json` to the real number (for example `0.1.0`; npm refuses a `-dev` version without `--tag`) (and run `npm install` so the lockfile follows).
4. Run the CI workflow by hand (Actions, "ci", Run workflow) and wait for all six jobs to go green.
5. `npm pack --dry-run` and check the file list: only `dist/agenticdone.mjs`, `README.md`, `LICENSE` and `package.json`.
6. Tag it: `git tag v0.x.y && git push origin v0.x.y`.

## Dependabot

`.github/dependabot.yml` opens a pull request weekly when a build tool or a GitHub Action has a new
version or a security fix. CI runs on every pull request, including these, so check that it is green before merging. The tool has no runtime dependencies, so these only ever touch
build and test tools.

## Before going public: checklist

Do each item and tick it here. Do not skip any.

- [x] **Licence chosen.** MIT, by the owner.
- [x] **Name checked.** The package is `agenticdefinitionofdone` and the short command is `agenticdone`.
      (The short command was `agenticdod`, renamed because "DoD" also means the US Department of Defense.)
      Web searches on 2026-12-22 found no product or tool with these names, but that is not a trademark
      search. Do it at https://tmsearch.uspto.gov/ ("Basic word mark search"): look up the names as written,
      without spaces: `AgenticDefinitionofDone` (searched 2026-12-23: no results, live or dead) and
      `Agenticdone` (searched 2026-12-23: no results). Then read any live entry in software classes 9 or 42 and judge if it is close.
      Then re-check npm for `agenticdone` and `agenticdefinitionofdone`.
- [ ] **Clean history.** Commit messages contain Claude session links and the commit author is visible.
      Publish from a fresh squashed history, not by rewriting
      this one in place: `node scripts/public-snapshot.mjs ../agenticdone-public` makes a new folder with
      one "Initial commit" and nothing else. It never pushes. Check the author name and email on that commit.
- [ ] **Nothing private.** Search the whole tree and history for company or product names, personal
      emails, and secrets. Fixtures must stay made-up.
- [x] **CI on pull requests.** Runs on pushes to `main` and every pull request.
- [ ] **Branch protection.** Require CI and one review on `main`.
- [ ] **Security reporting.** Turn on private vulnerability reporting and check `SECURITY.md` matches.
- [ ] **Code of conduct contact.** `CODE_OF_CONDUCT.md` says to message the maintainer privately on GitHub; make sure that works for the new owner.
- [x] **`"private": true` removed**, with a publish lock added. Setting `AGENTICDONE_ALLOW_PUBLISH=yes` is the deliberate step that publishes.
