"""The whole database as one file, and back: PostgreSQL's own pg_dump and pg_restore.

The file holds the tables with their rules and the migration history as well as the rows, so a database
can be made from it with nothing else at hand. The programs are run inside the database's container:
theirs is always the server's own version, and pg_dump refuses a server newer than itself.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

# Where Docker is when the PATH does not say: the nightly run is started by macOS with a short one.
_DOCKER_PLACES = ("/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker")
_TIMEOUT_SECONDS = 600
# What a pg_dump file in this format begins with.
_MARK = b"PGDMP"


class DumpFailure(RuntimeError):
    """The file could not be written or read back. The message is safe to show: it never repeats what
    the program printed, which can hold a row."""


@dataclass(frozen=True)
class PostgresTools:
    """`prefix` is what runs a program where the database is; `options` how it signs in there."""

    prefix: tuple[str, ...]
    options: tuple[str, ...]

    def _run(self, words: list[str], what: str, **files: object) -> None:
        try:
            done = subprocess.run([*self.prefix, *words], stderr=subprocess.PIPE, timeout=_TIMEOUT_SECONDS, **files)
        except (OSError, subprocess.TimeoutExpired) as error:
            raise DumpFailure(f"{what}: {type(error).__name__}.") from error
        if done.returncode != 0:
            raise DumpFailure(f"{what}: {words[0]} ended with {done.returncode}.")

    def dump(self, database: str, snapshot: str, path: Path) -> None:
        """Write the database to `path` as it stood at `snapshot`, the moment the other files are of."""
        with path.open("wb") as file:
            self._run(
                ["pg_dump", *self.options, "--format=custom", "--no-owner", "--no-privileges", f"--snapshot={snapshot}", f"--dbname={database}"],
                "The database could not be copied",
                stdin=subprocess.DEVNULL,
                stdout=file,
            )
            file.flush()
            os.fsync(file.fileno())
        with path.open("rb") as file:
            if file.read(len(_MARK)) != _MARK:
                raise DumpFailure("The database could not be copied: the file is not whole.")

    def restore(self, path: Path, database: str) -> None:
        """Fill an empty database from the file: all of it, or nothing."""
        with path.open("rb") as file:
            self._run(
                ["pg_restore", *self.options, "--no-owner", "--no-privileges", "--exit-on-error", "--single-transaction", f"--dbname={database}"],
                "The copy could not be put back",
                stdin=file,
                stdout=subprocess.DEVNULL,
            )


def in_container(container: str, user: str) -> PostgresTools:
    docker = shutil.which("docker") or next((place for place in _DOCKER_PLACES if Path(place).is_file()), "docker")
    return PostgresTools((docker, "exec", "-i", container), (f"--username={user}", "--no-password"))
