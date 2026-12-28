# Ringil's fork

This is [yukiyokotani/office-open-xml-viewer](https://github.com/yukiyokotani/office-open-xml-viewer)
(MIT, by Yuki Yokotani) as Ringil uses it: the component that shows Word,
Excel and PowerPoint files, read only, on the person's own computer.

- Branch `ringil` starts at upstream's `v0.92.0` (`e68412ed`). It is frozen
  there: upstream's changes come in only when we choose them.
- `ringil/build.sh VERSION OUT` makes the component, `office-VERSION.tar.gz`:
  the browser library's own files and the licences, nothing else.
- A tag `ringil-VERSION` has it built twice on clean machines, and published
  only if both are the same, byte by byte.
- `main` stays as upstream's. Its workflows are not run here.
