"""Run the same checks on a built or downloaded Orchestra ZIP as on macOS CI."""

import argparse
import hashlib
import json
import os
import platform
import plistlib
import subprocess
import tempfile
from pathlib import Path


root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("arch", choices=["arm64", "x64"])
parser.add_argument("--dist", type=Path, default=root / "dist")
parser.add_argument(
    "--allow-rosetta",
    action="store_true",
    help="also allow a translated x64 smoke test on Apple silicon",
)
args = parser.parse_args()

if platform.system() != "Darwin":
    parser.error("A Mac is required to launch the application")
cpu = {"arm64": "arm64", "x64": "x86_64"}[args.arch]
# A translated Python process can report x86_64 on an Apple silicon host.
translated = subprocess.check_output(
    ["sysctl", "-in", "sysctl.proc_translated"], text=True
)
host = "arm64" if translated.strip() == "1" else platform.machine()
if host != cpu and not (args.allow_rosetta and host == "arm64" and cpu == "x86_64"):
    parser.error(f"Native {args.arch} check requires {cpu} hardware (host: {host})")

archive = args.dist / f"Orchestra-mac-{args.arch}.zip"
digest = hashlib.sha256()
with archive.open("rb") as stream:
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
checksum = f"{digest.hexdigest()}  {archive.name}"
if archive.with_suffix(".zip.sha256").read_text().rstrip("\n") != checksum:
    raise SystemExit(f"Checksum or filename mismatch for {archive.name}")
print(checksum, flush=True)

with tempfile.TemporaryDirectory(prefix="orchestra-") as work:
    directory = Path(work).resolve()
    subprocess.run(["ditto", "-x", "-k", archive, directory], check=True)
    bundle = directory / "Orchestra.app"
    subprocess.run(
        ["codesign", "--verify", "--deep", "--strict", "--verbose", bundle], check=True
    )
    info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
    version = json.loads((root / "package.json").read_text())["version"]
    if info["CFBundleShortVersionString"] != version:
        raise SystemExit(f"Expected Orchestra {version}")
    executable = bundle / "Contents/MacOS/Orchestra"
    actual = subprocess.check_output(["lipo", "-archs", executable], text=True).strip()
    if actual != cpu:
        raise SystemExit(f"Expected {cpu} executable, found {actual}")
    mode = "native" if host == cpu else "Rosetta"
    print(f"Launching Orchestra {version} ({cpu}, {mode})", flush=True)
    # Remove the temporary smoke profile together with the extracted app.
    log = subprocess.check_output(
        [executable, "--smoke-test"],
        timeout=90,
        text=True,
        env={**os.environ, "TMPDIR": str(directory)},
    )
    print(log, end="")
    if "Orchestra smoke OK" not in log.splitlines():
        raise SystemExit("Missing GUI smoke-test result")
