# Editra

**Editra is a JavaScript rich-text editor for web applications.** Embed it in a
form or document workspace, choose the tools your users need, and read the
edited HTML through the same API in both themes.

[Live demo](https://www.editra.in/demo.html) · [Examples](https://www.editra.in/samples.html) · [User guide](docs/USER_GUIDE.md) · [API reference](docs/API_REFERENCE.md) · [npm](https://www.npmjs.com/package/editra-js) · [MIT license](LICENSE)

## Choose an editing experience

| Use case | Configuration |
| --- | --- |
| Reports, proposals and letters | Choose **Word** for page sizes, margins, a ruler, headers and footers. |
| Forms and messages | Choose **Classic** for continuous editing. A `textarea` stays synchronized for form submission. |
| A focused editing toolbar | Select plugins and commands for the task. See [modular loading](examples/modular-loading.html). |
| Document exchange | Import supported DOCX and HTML content. Export HTML or DOCX, or use browser print to save a PDF. |

Print layout varies by browser. Word may repaginate exported DOCX files.

## Quick start

Install the [npm package](https://www.npmjs.com/package/editra-js).

```sh
npm install --save-exact editra-js@1.0.1
```

Copy the contents of `node_modules/editra-js/` into a public directory served
at `/vendor/editra/` on your application's origin. Keep the folder structure
intact so the loader can find the core, themes and plugins.

Save the following as `index.html` in the web root and serve it over HTTP.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Editra example</title>
    <link rel="stylesheet" href="/vendor/editra/themes/word.css">
  </head>
  <body>
    <div id="editor"><p>Start writing here.</p></div>
    <script src="/vendor/editra/dist/editra.js"></script>
    <script>
      Editra.init({
        selector: "#editor",
        baseUrl: "/vendor/editra/",
        theme: "Word"
      }).catch(console.error);
    </script>
  </body>
</html>
```

For a continuous editor, switch to `theme: "Classic"` and
`themes/classic.css`. To integrate with a form, use a named `textarea` with
the same ID in place of the `div`. See the [feedback form](examples/feedback-form.html).

### JavaScript modules

The package includes ES module and CommonJS entry points and TypeScript
declarations. In a browser bundle, keep the host element, stylesheet and
public assets from the quick start. Replace the two script tags with your
application entry point.

```js
import Editra from "editra-js";

const editor = await Editra.init({
  selector: "#editor",
  baseUrl: "/vendor/editra/",
  theme: "Word"
});

const html = editor.getCode();
```

Call `editor.destroy()` when removing the view. See [initialization and options](docs/API_REFERENCE.md)
and the [plugin developer guide](docs/PLUGIN_DEVELOPER_GUIDE.md).

## Run the examples locally

From a repository checkout, run `node serve.js` and open
[the full editor](http://127.0.0.1:8080/examples/full.html). The examples
load scripts dynamically and require an HTTP server.

- **Word** — [Div editor](examples/word-div-modular.html) and [textarea form](examples/word-textarea-modular.html) with modular loading.
- **Classic** — [Continuous editing](examples/classic-theme.html) and [single-bundle textarea](examples/classic-textarea-single.html).

### Document templates (prototype)

Try the [document template prototype](examples/document-templates.html) with a sample invoice or report.
Preview one record or generate separate HTML and DOCX files. See the
[template API and limits](docs/API_REFERENCE.md#repeated-row-templates).

The prototype uses one repeatable table row and preserves the editable
template. Use the source checkout for this example. Features on a development
branch may differ from the published package.

## Project resources

- **Using Editra** — [Feature guide](docs/FEATURE_GUIDE.md), [Help and FAQ](docs/HELP.md), [About](docs/ABOUT.md)
- **Extending Editra** — [Document schema](docs/EDITRA-DOCUMENT-SCHEMA.json), [Plugin registry](docs/PLUGIN_REGISTRY_SPEC.md), [Plugin marketplace](docs/PLUGIN_MARKETPLACE.md)
- **Deploying Editra** — [Security guide](docs/SECURITY.md), [Compliance](docs/COMPLIANCE.md), [Performance](docs/PERFORMANCE.md)
- **Following development** — [Release notes](RELEASE_NOTES.md), [Roadmap](docs/ROADMAP.md)

## Contributing and security

Read the [community guidelines](CODE_OF_CONDUCT.md) and see
[Contributing](CONTRIBUTING.md) for local setup, testing and pull requests.
Use [GitHub Issues](https://github.com/editra-js/Editra/issues) for ordinary bugs
and feature requests. Report suspected vulnerabilities privately using the
[security policy](SECURITY.md).

## License

Editra is available under the [MIT License](LICENSE).
Bundled third-party software has [separate notices](vendor/THIRD_PARTY_LICENSES.md).
