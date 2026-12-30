"""Check ad-hoc CodeDirectory page hashes and the main bundle seals on Linux.

Ad-hoc signatures have no CMS certificate. rcodesign 0.29.0's verify
subcommand expects one. Apple codesign --deep --strict runs separately
on the macOS builder and is authoritative for macOS policy.
"""
from hashlib import sha256
from pathlib import Path
import plistlib
from struct import unpack_from
import sys


def digest(data):
    return sha256(data).digest()


def check(path, resources=None):
    data = path.read_bytes()
    pos = 32
    for _ in range(unpack_from("<I", data, 16)[0]):
        cmd, size = unpack_from("<II", data, pos)
        if cmd == 0x1D:  # LC_CODE_SIGNATURE
            start = unpack_from("<I", data, pos + 8)[0]
            break
        pos += size
    else:
        raise ValueError(f"No signature: {path}")
    magic, _, count = unpack_from(">III", data, start)
    assert magic == 0xFADE0CC0
    entries = dict(unpack_from(">II", data, start + 12 + i * 8) for i in range(count))
    offset = start + entries[0]
    # Apple's CS_CodeDirectory layout in Security/CSCommon.h
    magic, _, _, flags, base, _, special, pages, limit = unpack_from(">9I", data, offset)
    width, algo, _, exponent = unpack_from(">4B", data, offset + 36)
    assert magic == 0xFADE0C02 and flags & 2  # ad hoc
    assert width == 32 and algo == 2 and start == limit  # SHA-256
    block = 1 << exponent
    assert pages == (limit + block - 1) // block
    for index in range(pages):
        page = data[index * block : min((index + 1) * block, limit)]
        slot = offset + base + width * index
        assert digest(page) == data[slot : slot + width], path
    if resources is not None:
        assert special >= 3
        for index, file in ((1, resources / "Info.plist"), (3, resources / "_CodeSignature/CodeResources")):
            slot = offset + base - width * index
            assert digest(file.read_bytes()) == data[slot : slot + width], file


contents = Path(sys.argv[1]) / "Contents"
for p in contents.rglob("*"):
    if p.is_symlink() or not p.is_file():
        continue
    with p.open("rb") as f:
        if f.read(4) == b"\xcf\xfa\xed\xfe":
            check(p, p.parent.parent if p.parent.name == "MacOS" else None)

seal = plistlib.loads((contents / "_CodeSignature/CodeResources").read_bytes())["files2"]
for filename in ["Resources/app.asar", "Resources/electron.icns"]:
    assert seal[filename]["hash2"] == digest((contents / filename).read_bytes())
print("Ad-hoc page hashes, application metadata and ASAR resource seal verified.")
