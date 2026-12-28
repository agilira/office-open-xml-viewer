"""Packs what a page loads of dist into a .tar.gz, the same bytes each time:

    python3 -I ringil/pack.py dist out.tar.gz

The entries below and every file they name, with the licences.
"""
import gzip
import io
import pathlib
import re
import sys
import tarfile

ENTRIES = ["docx", "xlsx", "pptx", "math", "three-d", "region-map", "chart-ex", "tiff", "metafile"]
LICENCES = ["LICENSE", "THIRD_PARTY_NOTICES.md"]
NAMED = re.compile(rb"[\w.-]+\.(?:mjs|js|wasm|ttf|woff2|json)\b")


def wanted(dist):
    named = {}
    for f in dist.rglob("*"):
        if f.is_file():
            named.setdefault(f.name.encode(), []).append(f)
    seen, queue = set(), [dist / f"{e}.mjs" for e in ENTRIES]
    while queue:
        f = queue.pop()
        if f in seen:
            continue
        seen.add(f)
        if f.suffix != ".wasm":
            for name in set(NAMED.findall(f.read_bytes())):
                queue += named.get(name, [])
    return seen


def main(dist, out):
    root = pathlib.Path(__file__).resolve().parent.parent
    files = {f.relative_to(dist).as_posix(): f for f in wanted(dist)}
    files |= {name: root / name for name in LICENCES}
    with open(out, "wb") as raw, gzip.GzipFile("", "wb", 9, raw, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            for name in sorted(files):
                data = files[name].read_bytes()
                info = tarfile.TarInfo(name)
                info.size, info.mode = len(data), 0o644
                tar.addfile(info, io.BytesIO(data))
    print(len(files), "files,", sum(f.stat().st_size for f in files.values()), "bytes")


main(pathlib.Path(sys.argv[1]), sys.argv[2])
