#!/usr/bin/env python3
"""Append a file into an existing APK/zip with a deterministic archive entry name."""

import sys
import zipfile
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 4:
        print("usage: add_file_to_zip.py <apk> <payload> <entry-name>", file=sys.stderr)
        return 2

    apk_path = Path(sys.argv[1])
    payload_path = Path(sys.argv[2])
    entry_name = sys.argv[3]

    if not apk_path.is_file():
        print(f"APK not found: {apk_path}", file=sys.stderr)
        return 1
    if not payload_path.is_file():
        print(f"payload not found: {payload_path}", file=sys.stderr)
        return 1

    with zipfile.ZipFile(apk_path, "a", compression=zipfile.ZIP_STORED) as archive:
        archive.write(payload_path, entry_name, compress_type=zipfile.ZIP_STORED)

    print(f"added {payload_path} as {entry_name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

