#!/usr/bin/env python3
"""Advisory-locked PostgreSQL migration runner and schema revision verifier."""

from __future__ import annotations

import argparse
import asyncio
import os
import re
from pathlib import Path

import asyncpg

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "backend" / "migrations"
SCHEMA_FILE = Path(__file__).resolve().parents[1] / "backend" / "schema.sql"
MIGRATION_LOCK_KEY = 78246109


def _parse_version(path: Path) -> int:
    match = re.match(r"^(\d+)_", path.name)
    if not match:
        raise ValueError(f"Invalid migration filename: {path.name}")
    return int(match.group(1))


def _strip_psql_meta(sql_text: str) -> str:
    lines = [line for line in sql_text.splitlines() if not line.lstrip().startswith("\\")]
    return "\n".join(lines)


def _discover_migrations() -> list[tuple[int, Path]]:
    items = [(_parse_version(p), p) for p in sorted(MIGRATIONS_DIR.glob("*.sql"))]
    return sorted(items, key=lambda item: item[0])


async def run_migrations(database_url: str, *, check_only: bool = False, init_schema: bool = False) -> list[int]:
    migrations = _discover_migrations()
    expected_versions = [ver for ver, _ in migrations]
    conn = await asyncpg.connect(database_url)
    try:
        await conn.execute("SELECT pg_advisory_lock($1)", MIGRATION_LOCK_KEY)
        try:
            if init_schema:
                await conn.execute(_strip_psql_meta(SCHEMA_FILE.read_text(encoding="utf-8")))

            table_exists = await conn.fetchval("SELECT to_regclass('public.ner_schema_migrations') IS NOT NULL")
            applied: set[int] = set()
            if table_exists:
                rows = await conn.fetch("SELECT version FROM public.ner_schema_migrations ORDER BY version")
                applied = {int(r["version"]) for r in rows}

            has_terrain = await conn.fetchval(
                "SELECT EXISTS(SELECT 1 FROM pg_attribute "
                "WHERE attrelid = to_regclass('public.road_segments') AND attname = 'terrain_coverage' AND NOT attisdropped)"
            )
            max_applied = max(applied, default=0)
            if check_only:
                if max_applied < max(expected_versions, default=0):
                    missing = [v for v in expected_versions if v > max_applied]
                    raise SystemExit(f"Missing schema migrations: {missing} (applied={sorted(applied)})")
                return sorted(applied)

            for version, sql_path in migrations:
                if version in applied or version <= max_applied:
                    continue
                if version == 1 and has_terrain:
                    await conn.execute(
                        "CREATE TABLE IF NOT EXISTS public.ner_schema_migrations "
                        "(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()); "
                        "INSERT INTO public.ner_schema_migrations(version) VALUES (1) ON CONFLICT DO NOTHING;"
                    )
                    applied.add(1)
                    max_applied = max(max_applied, 1)
                    continue
                sql_body = _strip_psql_meta(sql_path.read_text(encoding="utf-8"))
                try:
                    await conn.execute(sql_body)
                except Exception:
                    if conn.is_in_transaction():
                        await conn.execute("ROLLBACK")
                    raise
                applied.add(version)
                max_applied = max(max_applied, version)

            rows = await conn.fetch("SELECT version FROM public.ner_schema_migrations ORDER BY version")
            return [int(r["version"]) for r in rows]
        finally:
            if conn.is_in_transaction():
                await conn.execute("ROLLBACK")
            await conn.execute("SELECT pg_advisory_unlock($1)", MIGRATION_LOCK_KEY)
    finally:
        await conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Apply and verify PostgreSQL schema migrations")
    parser.add_argument(
        "--database-url",
        default=os.getenv("NER_ADMIN_DATABASE_URL") or os.getenv("NER_TEST_DATABASE_URL") or os.getenv("DATABASE_URL"),
        help="Admin PostgreSQL connection URL",
    )
    parser.add_argument("--check", action="store_true", help="Fail unless all migrations are already applied")
    parser.add_argument("--init-schema", action="store_true", help="Initialize base schema.sql before migrations")
    args = parser.parse_args()
    if not args.database_url:
        raise SystemExit("Provide --database-url or set NER_ADMIN_DATABASE_URL / DATABASE_URL")

    applied = asyncio.run(run_migrations(args.database_url, check_only=args.check, init_schema=args.init_schema))
    print(f"Schema migrations verified: {applied}")


if __name__ == "__main__":
    main()
