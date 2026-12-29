# Editra Plugin Registry Specification

The canonical registry is [`plugins/registry.json`](../plugins/registry.json)
and its machine-readable contract is
[`plugins/registry.schema.json`](../plugins/registry.schema.json).

Each entry contains `id`, `name`, semantic `version`, `author`, `description`,
`compatibility`, and `type`. Built-ins may specify JavaScript and CSS entry
paths. Community entries additionally require:

- `entry`: allowlisted HTTPS or same-origin HTTP entry URL without redirects.
- `integrity`: SHA-256 digest of the exact UTF-8 entry bytes. Follow the [packaging and handshake requirements](PLUGIN_DEVELOPER_GUIDE.md#package-the-entry) for CSP and pinned assets.
- `permissions`: capability names requested from the host.
- `allowedCommands`: explicit command subset when command execution is needed.
- `ui`: whether the sandbox iframe is visible and its accessible title.

Example:

```json
{
  "id": "spell-checker",
  "name": "Spell Checker",
  "version": "1.0.0",
  "author": "Community Dev",
  "description": "Adds spell checking support",
  "compatibility": ">=1.0.0",
  "type": "community",
  "entry": "/plugins/spell-checker/1.0.0/index.html",
  "integrity": "sha256-BASE64_DIGEST",
  "permissions": ["document.readText"],
  "allowedCommands": [],
  "ui": { "visible": true, "title": "Spell Checker" }
}
```

Registry updates are pull-request reviewed. Entries are never accepted from
client-side form submissions. CI validates the schema, compatibility range,
duplicate IDs, entry URL format, permissions, allowlists and local entry digests.
A versioned URL alone does not establish content integrity.

## Deploying the sandbox example

Firefox and WebKit can block resources covered only by 'self' in an opaque
sandboxed srcdoc. The local server uses tools/community-example.js to check
the source digest, bind the sample policy to the two exact script and style
URLs and pin the resulting entry in the served registry. For static deployment,
use your trusted deployment origin at build time, mirror the restrictions in
response headers, retain asset integrity and compute the registry digest
over the final bytes. Never derive trusted origins from an arbitrary Host
header. Keep the sandbox opaque.
