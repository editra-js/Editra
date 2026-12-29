# Contributing to Editra

Thank you for helping improve Editra. Bug reports, accessibility improvements,
documentation corrections, examples and focused code changes are welcome.

Please read the [community guidelines](CODE_OF_CONDUCT.md) before participating.
Use the [issue chooser](https://github.com/editra-js/Editra/issues/new/choose) for public reports.

## Start with the right channel

- **Bug reports** — [Search existing issues](https://github.com/editra-js/Editra/issues) before opening a new one. Include the Editra version or commit, browser and OS, theme, host element, enabled plugins, reproduction steps, expected result and actual result. Use a minimal document with fictional data.
- **Feature requests** — Describe the editing task and what users cannot do today. Discuss changes to public commands, configuration or document formats before a large implementation.
- **Documentation and examples** — Include the page URL or file path, the affected section and what you expected to find.
- **Security reports** — Follow the [private reporting process](SECURITY.md). Keep exploit details and sensitive documents out of issues and pull requests.

## Set up a development checkout

Fork [editra-js/Editra](https://github.com/editra-js/Editra), then clone your fork.
Use Node.js 22 and npm to match CI. Replace `YOUR-USERNAME` with your GitHub username.

```sh
git clone https://github.com/YOUR-USERNAME/Editra.git
cd Editra
git remote add upstream https://github.com/editra-js/Editra.git
git switch -c fix/short-description
npm ci --ignore-scripts
node tests/automation/verify-project.js
node serve.js
```

Open [the full editor](http://127.0.0.1:8080/examples/full.html).
Run tests in another terminal. Use `fix/`, `feature/` or `docs/` for your branch.

## Make a focused change

Edit the source in `core/`, `plugins/`, `ui/` or `themes/`. Generate distribution
files with the build tools. Keep unrelated generated changes out of the pull request.

- Preserve selection, undo and redo, keyboard access and cleanup on `destroy()`.
- Keep public methods, command names and callbacks compatible. Update `index.d.ts`, the [API reference](docs/API_REFERENCE.md) and examples when the API changes.
- Add a regression test for a bug or a behavioral test for a new feature.
- Check [architecture and development guidelines](docs/CONTRIBUTING.md) and the [plugin guide](docs/PLUGIN_DEVELOPER_GUIDE.md) when changing plugin behavior.

## Test your change

Start with the smallest test that exercises the change. Run the applicable checks below.

| Change | Command |
| --- | --- |
| Repository structure and documentation | `node tests/automation/verify-project.js` |
| Source, documentation or packaging | `npm run test:unit` |
| Public API and declarations | `npm run test:types` |
| DOM, selection, security or lifecycle | `npm run test:browser:installed` |
| Browser-specific behavior and layout | `npm run test:cross-browser` |
| Distribution and package contents | `npm run build` followed by `npm run pack:check` |
| Integrated security checks | `npm run security:assurance` |

For Playwright, install the required browsers with
`npx playwright install chromium firefox webkit`. To run one specification,
use `npx playwright test tests/playwright/clipboard.spec.js --project=chromium`.

## Submit a pull request

1. Bring your branch up to date with `upstream/main`. Open the pull request against `main`.
2. Explain the problem, the change and any compatibility or security implications. Link the issue and a runnable example when available.
3. List the checks you ran, their results and any checks you could not run.
4. For UI changes, include screenshots or a short recording. Check Word and Classic with both `div` and `textarea` hosts, including keyboard interaction.
5. Confirm that new assets and dependencies have compatible licenses. Leave release version changes to an approved release.

Contributions are accepted under the [MIT License](LICENSE).
