# office-viewer: Word, Excel and PowerPoint files shown in the browser
### an AGILira library

office-viewer shows `.docx`, `.xlsx` and `.pptx` files on a Canvas, in the browser: no Office, no server, nothing sent anywhere. It reads and never writes. It is the viewer of Ringil, which shows files of people it does not know, on their own computer.

It began as [office-open-xml-viewer](https://github.com/yukiyokotani/office-open-xml-viewer) 0.92.0 by Yuki Yokotani (silurus), published as `@silurus/ooxml`, whose work it keeps whole: the parsers in Rust and WebAssembly, the renderers in TypeScript, the API. The packages keep its names, so that its news can still be taken in. office-viewer is not affiliated with it, nor endorsed by its author. For anything but Ringil, the original is the one to use.

**[What differs](#what-differs) • [Use](#use) • [Build](#build) • [Security & Privacy](#security--privacy) • [Testing](#testing) • [Documentation](#documentation)**

## Project scope: read-only viewing

It shows files, and lets text be selected and searched. Changing and saving them is out of scope, as it is for the original.

## What differs

- **Limits.** More of what a file can ask for is bounded, so that one made to take all the time or memory is an error: long paragraphs, tables, SVG pictures, text of a sheet
- **Excel.** The column headings are taller and the row numbers are centred
- **The build.** One archive with the browser library and its licences, the same bytes each time
- Upstream's workflows are not run here, and nothing is published to npm

Release by release: [changelog](./changelog/). What came before is in upstream's [CHANGELOG.md](./CHANGELOG.md).

## Use

The API and the names are upstream's, described in [its README](https://github.com/yukiyokotani/office-open-xml-viewer/blob/v0.92.0/README.md):

```js
import { DocxScrollViewer } from "./docx.mjs";

const viewer = new DocxScrollViewer(document.getElementById("page"), {
  mode: "worker", // laid out beside the page, which goes on answering
});
await viewer.load(bytes); // an ArrayBuffer; a file past the limits is an error
```

`XlsxViewer` and `PptxViewer`, in `xlsx.mjs` and `pptx.mjs`, do the same for the others.

## Build

It wants Rust with `wasm32-unknown-unknown`, wasm-pack, Node, pnpm and Python. The versions the release is built with are in [the workflow](./.github/workflows/ringil.yml).

```sh
ringil/build.sh VERSION OUT    # OUT/office-VERSION.tar.gz
```

A tag `vVERSION` has it built twice on clean machines, and published only if both are the same, byte by byte.

The branch is `ringil`. `main` stays as upstream's, whose changes come in only when we choose them.

## Security & Privacy

A file is not to be trusted. It runs no script, and what it asks for is bounded: the size it unzips to, cells, pages, pictures, and the work of laying it out. A file past a bound is an error.

- A bound is no sandbox. Show files you do not know in a page of their own, of no origin and no network, and close it when it does not answer
- `mode: "worker"` keeps the page answering while a file is read. SVG pictures are always drawn by the page itself, and one made for it can still keep it busy
- The names of a file's fonts are asked of the font source you set, if you set one
- `resourceLimits` and `internalLimitScale` change the bounds; the ones they have are for people's own computers

To report a vulnerability: [SECURITY.md](./SECURITY.md).

## Testing

```sh
pnpm install && pnpm build:wasm
pnpm test
```

## Documentation

- **[Changelog](./changelog/)** - What changed here, release by release
- **[Documentation for who works on it](./docs/README.md)** - Upstream's, kept
- **[Migration to 0.90](./docs/migration-0.90.md)**, **[older Office files](./docs/legacy-office-conversion.md)**, **[OpenDocument](./docs/opendocument.md)** - Upstream's guides

## License

[MIT](./LICENSE), as the original: copyright of Yuki Yokotani for what comes from it, of AGILira for the rest. What it is made with: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

---

office-viewer • an AGILira library
