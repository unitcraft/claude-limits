# -*- coding: utf-8 -*-
"""Run the nova compiler for claude-limits -- always a COPY, never the one in the nova tree.

    python scripts/nova_run.py <nova arguments...>      (./nova.sh is this, one line)

WHY (2026-10-01). A running `nova.exe` holds its file, and the nova integrator's
`cargo build` cannot replace a held file: two rebuilds carrying a compiler fix failed
with "failed to remove file ... Access is denied" while this project's builds and tests
ran `../nova/nova-cli/target/release/nova.exe` directly. The binary is therefore copied
into `target/nova-bin/` whenever it differs from the tree's, and the copy is what runs.
`scripts/check-no-shared-compiler.py` holds the rule.

ONE DOOR, IN PYTHON, BY CONVENTION (the integrator, 2026-10-02): the copying used to be
written twice, in `nova.sh` and in a PowerShell twin, and two implementations of one rule
drift at the first edit. The shell wrapper is one line that calls this; the PowerShell
twin is gone.

The main nova repository is the sibling directory `nova` (override with
NOVA_MAIN_REPO). `NOVA_RUN_WHICH=1` prints the executable that would run and exits --
the guard asks it, rather than reading this file's text.

THE COMPILER IS A RELEASE, `nova-oracle-<version>` (2026-12-07, owner's word), and
per-module compilation is on (`NOVA_MULTI_TU=1`, the release's own opt-in). Where it
is looked for, first match wins:

  1. NOVA_MAIN_REPO      -- a DEVELOPMENT TREE, laid out as the monorepo: the binary
                           at `nova-cli/target/release/`, the runtime and the GC under
                           `compiler-codegen/`. For a compiler being worked on.
  2. NOVA_RELEASE_DIR    -- an unpacked release, as its `setup-env.ps1` sees it.
  3. ../nova-oracle-<version>  -- beside this repository, the usual place.

Nothing else is guessed: a sibling tree called `nova` is NOT taken silently, because a
build on another compiler than the release's is exactly what nobody notices.
`python scripts/nova_run.py --release` prints the release's download URL and SHA-256,
tab-separated -- CI downloads from these two values rather than a second copy of them.
"""
import filecmp
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

# The one compiler this repository builds with. Bump both lines together, with a
# green local run on the new version, as NOVA_REF used to be bumped.
ORACLE = "0.1.13"
RELEASE_SHA256 = "7a04c3aadef402a22c5ce0a0cf192504ac5e2e7fc8c0617323e63b55cba6b3db"


def release_name() -> str:
    """The folder the unpacked release is looked for in (the archive's own folder is
    `nova-oracle-<version>-windows-x86_64`; rename it, or name it in NOVA_RELEASE_DIR)."""
    return f"nova-oracle-{ORACLE}"


def release_url() -> str:
    base = f"https://github.com/nv-lang/nova/releases/download/oracle-v{ORACLE}"
    return f"{base}/{release_name()}-windows-x86_64.zip"


def main_repo() -> pathlib.Path:
    env = os.environ.get("NOVA_MAIN_REPO")
    return pathlib.Path(env).resolve() if env else (ROOT.parent / "nova").resolve()


def release_dir() -> pathlib.Path:
    """The unpacked release: NOVA_RELEASE_DIR, else `../nova-oracle-<version>`."""
    env = os.environ.get("NOVA_RELEASE_DIR")
    return pathlib.Path(env).resolve() if env else (ROOT.parent / release_name()).resolve()


def release_binary(r: pathlib.Path) -> pathlib.Path:
    p = r / "nova.exe"
    if p.is_file():
        return p
    sys.stderr.write(f"nova_run: no nova.exe in the release '{r}'\n")
    hint_release()
    sys.exit(1)


def hint_release() -> None:
    sys.stderr.write("nova_run: the compiler is the nova-oracle release; unpack it to "
                     f"'{ROOT.parent / release_name()}' or set NOVA_RELEASE_DIR to where it is,\n")
    sys.stderr.write(f"nova_run:   {release_url()}\n")
    sys.stderr.write(f"nova_run:   sha256 {RELEASE_SHA256}\n")
    sys.stderr.write("nova_run: or set NOVA_MAIN_REPO to a development tree's root\n")


def tree_binary(m: pathlib.Path) -> pathlib.Path:
    for name in ("nova.exe", "nova"):
        p = m / "nova-cli" / "target" / "release" / name
        if p.is_file():
            return p
    sys.stderr.write(f"nova_run: nova binary not found under '{m}' -- set NOVA_MAIN_REPO to the nova checkout\n")
    sys.stderr.write("nova_run: build it with: cd \"$NOVA_MAIN_REPO/nova-cli\" && cargo build --release\n")
    sys.exit(1)


def fresh_copy(src: pathlib.Path) -> pathlib.Path:
    """The copy beside this repository, refreshed when the tree's binary changed."""
    copy_dir = ROOT / "target" / "nova-bin"
    copy = copy_dir / src.name
    if copy.is_file() and filecmp.cmp(src, copy, shallow=False):
        return copy
    copy_dir.mkdir(parents=True, exist_ok=True)
    # A private temporary name: two runs refreshing at once never see a half-written
    # binary, and the copy in use is replaced only by a whole one.
    tmp = copy_dir / f".{src.name}.{os.getpid()}"
    try:
        shutil.copy2(src, tmp)
        os.replace(tmp, copy)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        if not copy.is_file():
            sys.stderr.write(f"nova_run: could not copy the compiler to {copy_dir}\n")
            sys.exit(1)
        # Busy (another run uses the copy): keep it rather than fall back to the
        # tree's binary, which is the one file not to hold.
        sys.stderr.write("nova_run: the compiler copy is in use and was not refreshed; running the previous copy\n")
    return copy


def tree_env(m: pathlib.Path, env: dict) -> None:
    """A development tree: the monorepo's own layout."""
    env["NOVA_STD_PATH"] = str(m / "std" / "src")
    env["NOVA_RT_DIR"] = str(m / "compiler-codegen" / "nova_rt")
    env["NOVA_CG_INCLUDE"] = str(m / "compiler-codegen")
    vcpkg = m / "compiler-codegen" / "vcpkg_installed" / "x64-windows-static"
    env["NOVA_GC_LIB_DIR"] = str(vcpkg / "lib")
    env["NOVA_INCLUDE_DIR"] = str(vcpkg / "include")
    env["NOVA_GC_INCLUDE_DIR"] = env["NOVA_INCLUDE_DIR"]


def release_env(r: pathlib.Path, env: dict) -> None:
    """A release: the five variables its own `setup-env.ps1` sets, nothing more."""
    env["NOVA_STD_PATH"] = str(r / "std")
    env["NOVA_RT_DIR"] = str(r / "nova_rt")
    env["NOVA_CG_INCLUDE"] = str(r)
    env["NOVA_GC_LIB_DIR"] = str(r / "gc" / "lib")
    env["NOVA_GC_INCLUDE_DIR"] = str(r / "gc" / "include")
    env["NOVA_INCLUDE_DIR"] = env["NOVA_GC_INCLUDE_DIR"]


def main(argv):
    if argv[1:] == ["--release"]:
        print(f"{release_url()}\t{RELEASE_SHA256}")
        return 0
    env = dict(os.environ)
    if os.environ.get("NOVA_MAIN_REPO"):
        source = main_repo()
        exe = fresh_copy(tree_binary(source))
        tree_env(source, env)
    else:
        source = release_dir()
        exe = fresh_copy(release_binary(source))
        release_env(source, env)
    if os.environ.get("NOVA_RUN_WHICH") == "1":
        print(exe)
        return 0
    # Per-module compilation, the release's opt-in (owner's word 2026-12-07): the same
    # mode for every run here and in CI, whatever the shell around it has set -- which
    # is still honoured, by `0`, for an A/B against the single-unit build.
    env["NOVA_MULTI_TU"] = os.environ.get("NOVA_MULTI_TU") or "1"
    return subprocess.run([str(exe)] + argv[1:], env=env).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv))
