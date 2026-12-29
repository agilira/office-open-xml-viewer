# Security Policy

## Supported versions

The latest release of office-viewer.

## Reporting a Vulnerability

If you have discovered a vulnerability in office-viewer, please contact us at
**security@agilira.com**, and not through public issues or pull requests.

To help us address your report effectively, please include:

- **Steps to Reproduce**: how to reproduce the issue, or a proof of concept,
  with the file that shows it where there is one.
- **Relevant Tools**: the version of office-viewer, the browser and its version,
  and any tools used.
- **Tool Output**: logs, screenshots, or any other output that supports your
  findings.

A vulnerability that is also in the original should reach its author too,
through [its own policy](https://github.com/yukiyokotani/office-open-xml-viewer/security/policy).

## Handling untrusted documents

The library processes documents that may originate from untrusted sources.
Potential security vulnerabilities include denial of service through crafted
documents, bypasses of resource limits, unintended code execution, unexpected
network requests, information disclosure and unauthorized file access.

The library includes resource limits and other defensive measures, as described
in [Security & Privacy](README.md#security--privacy) in the README. These
measures reduce risk but do not constitute a security sandbox or guarantee safe
processing of arbitrary hostile documents.

Applications that process untrusted documents should consider the following:

- **Resource limits.** Retain the default limits unless your application
  requires otherwise. Increasing `resourceLimits`, `internalLimitScale` or
  worksheet limits may increase memory and CPU consumption. A Web Worker
  (`mode: 'worker'`) moves processing off the main thread but does not provide
  memory or process isolation. In server-side environments, consider running
  document processing in an isolated process with appropriate memory, CPU and
  execution time limits, and minimal privileges.
- **Document-derived content.** Treat text, names, link targets, error details
  and other document-derived values as untrusted input. When displaying plain
  text in the DOM, use `textContent` rather than `innerHTML`. Extracted text or
  Markdown should also be treated as untrusted input when passed to other
  systems, including AI agents, where document content may contain malicious
  instructions.
- **Hyperlinks.** The viewers' default click action opens only allowed URL
  schemes. A custom `onHyperlinkClick` handler receives the target from the
  document and replaces the default check. Use `openExternalHyperlink` or
  implement appropriate URL validation before opening document-derived links.
- **Fonts.** Configured font sources may receive font names derived from the
  document and make network requests from the user's browser. Consider the
  privacy implications of external font services when processing sensitive
  documents, and use self-hosted font sources where appropriate.
- **Encrypted files.** Successful decryption does not establish that a document
  is authentic or safe. The current decryption implementation does not verify
  the file's integrity tag. Treat decrypted content as untrusted input and do not
  rely on successful decryption as evidence of document integrity.
- **MCP server.** `ooxml-mcp-server` can read any local file accessible to its
  process unless access is restricted to
  [allowed roots](packages/mcp-server/README.md#restricting-file-access-allowed-roots).
  When exposing the server to untrusted users or agents, configure appropriate
  allowed roots and run it with the minimum filesystem permissions necessary.
