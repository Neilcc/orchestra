"""Give Electron and its helpers matching executable names before signing."""

import plistlib
from pathlib import Path
import struct
import sys


app = Path(sys.argv[1])
version, integrity, arch = sys.argv[2:]
contents = app / "Contents"
identifier = "com.github.neilcc.orchestra"
helpers = list((contents / "Frameworks").glob("Electron Helper*.app"))
assert len(helpers) == 4

for bundle in [app, *helpers]:
    plist = bundle / "Contents/Info.plist"
    props = plistlib.loads(plist.read_bytes())
    old = props["CFBundleName"]
    name = old.replace("Electron", "Orchestra", 1)
    executable = bundle / "Contents/MacOS" / old
    with executable.open("rb") as fp:
        magic, cpu = struct.unpack("<II", fp.read(8))
        assert magic == 0xFEEDFACF
        assert cpu == {"arm64": 0x100000C, "x64": 0x1000007}[arch]
    executable.rename(executable.with_name(name))
    props.update(
        CFBundleName=name,
        CFBundleDisplayName=name,
        CFBundleExecutable=name,
        CFBundleVersion=version,
        CFBundleShortVersionString=version,
    )
    if bundle == app:
        props["CFBundleIdentifier"] = identifier
        props["ElectronAsarIntegrity"] = {
            "Resources/app.asar": {"algorithm": "SHA256", "hash": integrity}
        }
    else:
        suffix = name.removeprefix("Orchestra Helper").strip(" ()").lower()
        props["CFBundleIdentifier"] = identifier + ".helper" + ("." + suffix if suffix else "")
    plist.write_bytes(plistlib.dumps(props))
    if bundle != app:
        bundle.rename(bundle.with_name(name + ".app"))
