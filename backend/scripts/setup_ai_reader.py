"""Set the password of the read-only `ai_reader` role used by the AI agent.

Run after `migrate.py` has created the role (migrations/20261211_001_ai_agent.sql).
The password is taken from AI_READER_PASSWORD (environment, then backend/.env).
If neither has one, a new password is generated and appended to backend/.env.
The password is never printed.

    python backend/scripts/setup_ai_reader.py --database-url postgresql://postgres@localhost/nextlink
"""
from __future__ import annotations

import argparse
import os
import secrets
import sys
from pathlib import Path

import psycopg2
from psycopg2 import sql

try:
    from scripts.migrate import MigrationError, selected_database_url
except ModuleNotFoundError:  # Direct execution: python backend/scripts/...
    from migrate import MigrationError, selected_database_url

ROLE = "ai_reader"
ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


def _password_from_env_file(path: Path) -> str:
    if not path.exists():
        return ""
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() == "AI_READER_PASSWORD":
            return value.strip().strip("'\"")
    return ""


def resolve_password(env_file: Path = ENV_FILE, write: bool = True) -> tuple[str, bool]:
    """(password, generated?)"""
    password = os.environ.get("AI_READER_PASSWORD", "").strip() or _password_from_env_file(env_file)
    if password:
        return password, False
    password = secrets.token_urlsafe(32)
    if write:
        with env_file.open("a", encoding="utf-8") as f:
            f.write(f"\n# read-only role for AI agent\nAI_READER_PASSWORD={password}\n")
    return password, True


def set_password(connection, password: str) -> None:
    with connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (ROLE,))
            if not cursor.fetchone():
                raise MigrationError(f"Role {ROLE} does not exist; run scripts/migrate.py first.")
            cursor.execute(sql.SQL("ALTER ROLE {} WITH LOGIN PASSWORD %s").format(sql.Identifier(ROLE)), (password,))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database-url", help="Explicit target database (operator connection)")
    parser.add_argument("--env-file", type=Path, default=ENV_FILE, help="Where to read/append AI_READER_PASSWORD")
    args = parser.parse_args(argv)
    try:
        url = selected_database_url(args.database_url)
        password, generated = resolve_password(args.env_file)
        connection = psycopg2.connect(url, connect_timeout=15)
        try:
            set_password(connection, password)
        finally:
            connection.close()
    except (MigrationError, psycopg2.Error, OSError) as exc:
        detail = str(exc) if isinstance(exc, MigrationError) else f"Database operation failed ({getattr(exc, 'pgcode', None) or 'connection/file error'})."
        print(detail, file=sys.stderr)
        return 1
    where = f"generated and appended to {args.env_file}" if generated else "taken from AI_READER_PASSWORD"
    print(f"Password of role {ROLE} set ({where}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
