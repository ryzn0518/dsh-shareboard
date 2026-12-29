# Contributing to Shareboard

Use fictional data and fresh profiles for tests. Keep database files, invitations, credentials and local paths out of commits and reports.

## Local checks

Use Node.js 24.22.3. From the project root, run the following commands.

```sh
npm ci --ignore-scripts
npm test
npm run test:browser
```

The Node test suite covers storage, permissions and HTTP behavior. The browser test uses an installed Chrome or a Chromium executable selected with `CHROME_PATH`. It runs a local server, creates disposable browser profiles, blocks off-origin requests and replaces clipboard writes with a test double. Set `SCREENSHOTS` to a temporary directory to save screenshots. Do not commit screenshots of live projects.

Use Biome 2.3.11 with the project configuration to format and lint the code.

```sh
biome format src test web/app.js web/style.css package.json
biome lint src test web
```

## Check the package in a real host

Run in a disposable shell with a supported DeepSeek Harness CLI and pnpm. Use this procedure for each target version, currently `0.3.0-rc.2` and `0.4.0-rc.1`. Keep both directories separate from your working profiles. The smoke plugin writes a test page to the specified home.

```sh
export DSH_HOME="$(mktemp -d)"
export SHAREBOARD_HOME="$(mktemp -d)"
npm pack --pack-destination "$DSH_HOME"
dsh plugin --profile web add "$DSH_HOME/dsh-shareboard-0.1.1.tgz"
SHAREBOARD_SMOKE=1 dsh web --patch ./test/smoke.patch.yml --no-open --port 14783 --host 127.0.0.1
```

Wait for `SHAREBOARD PASS: 4 host tools, version 2 private` and stop DSH with Ctrl+C. This checks real host registration, creation, listing, reading and editing. It calls the registered tools directly without a model. In the same test shell, run `"${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/.bin/dsh-shareboard" serve`. Leave the viewer running and use a second terminal with the same environment to run `dsh plugin --profile web exec dsh-shareboard login`. This command should return promptly. Long-running `dsh plugin exec` calls can hold the profile lock, so always use the executable directly for `serve`. Sign in locally and check that **Smoke test** contains **Second** in a private draft. Publish it for a disposable reader and reload its regular URL with DSH stopped.

## Design constraints

- Keep publication and membership controls out of the agent tool bundle. Users review a specific version and audience before publishing.
- Check access again when returning the HTML. The shell, metadata and rendered document have different readers.
- Preserve a page's identity, immutable versions and separate draft and published pointers. Reject stale updates.
- Use only public DSH APIs and self-contained examples.
- Include regression tests for permission, persistence and browser behavior changes. Describe which host versions you exercised.
