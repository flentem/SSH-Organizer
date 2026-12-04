# Releasing

Releases are made by a maintainer. Nothing is published automatically.

## 1. Prepare

1. Make sure `dev` is green in CI: unit tests on Linux, Windows and macOS, plus the browser tests.
   - Then merge `dev` into `main`: `git switch main && git merge dev`.
   - Steps 2–4 below happen on `main`. Merge `main` back into `dev` afterwards.
2. Update the version: `npm version <patch|minor> --no-git-tag-version`.
   - Stay below 1.0.0 until every storage provider has been tested against the real service and the manual checks below pass.
   - For the first release, skip this step: `package.json` is already at 0.1.0.
3. In `CHANGELOG.md`:
   - move the **Unreleased** entries under a new version heading and add the date, e.g. `## [0.1.1] - 2027-01-15`;
   - add the matching compare link at the bottom.
4. Commit: `git commit -am "Release vX.Y.Z"`.

## 2. Manual checks in VS Code

The automated tests use a simulated VS Code API. Check these by hand in a real VS Code, using fictional test hosts:

- [ ] Install the VSIX in a clean profile (`code --profile release-test --install-extension ssh-organizer-X.Y.Z.vsix`).
- [ ] Upgrade over the previous version: groups, colors, favorites, folders and synchronization settings are kept.
- [ ] The sidebar renders in the dark, light and high-contrast themes. Search, expand and collapse work.
- [ ] Drag and drop:
  - [ ] a host onto a host creates a group;
  - [ ] a host onto a group moves it;
  - [ ] the indentation guides move a host between levels.
- [ ] Native and custom context menus show the right items for groups, hosts and folders.
- [ ] Add, edit, duplicate and delete a host. Check that the SSH configuration and its backup are correct.
- [ ] Connect in the current window and in a new window. Open a saved remote folder. **Remember Current Remote Folder** works in a remote window.
- [ ] Export, then import the exported file again.
- [ ] For every storage provider that is meant to be supported in this release, using a test account and two VS Code profiles or computers:
  - [ ] first synchronization;
  - [ ] a change on each side;
  - [ ] a conflict;
  - [ ] a wrong master key;
  - [ ] disabling synchronization.

## 3. Package

```sh
npm ci
npm test
npm run package:files   # review the file list: no tests, docs, keys or personal files
npm run package         # creates ssh-organizer-X.Y.Z.vsix (or run ./scripts/build-vsix.sh)
```

Install the VSIX and repeat a quick smoke test.

## 4. Publish

1. Tag the release and push it: `git tag vX.Y.Z && git push origin main vX.Y.Z`.
2. Create a GitHub release for the tag, attach the VSIX and copy the changelog entry.
3. Marketplace (optional): `npx vsce publish --packagePath <file>.vsix`. This needs a publisher account and a personal access token. Never commit the token.

The publisher ID in `package.json` must match the Marketplace publisher account. Changing the publisher or `name` changes the extension ID. See [ARCHITECTURE.md](ARCHITECTURE.md#compatibility) before doing so.
