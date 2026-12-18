"""Import literal data from a BotHost SQL export into a newly migrated FamQ database."""
import argparse
import os
import re
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

import psycopg
from psycopg import sql
from pglast import ast, parse_sql, split


def read_rows(path):
    # BotHost includes database selection, DDL and legacy triggers. The application
    # owns its schema. Only decoded literal values are ever sent to the database.
    source = path.read_text(encoding="utf-8-sig")
    source = re.sub(r"^\\connect\s+[^\n]*$", "", source, flags=re.MULTILINE)
    rows = defaultdict(list)
    columns = {}
    for statement in split(source, with_parser=False):
        body = re.sub(r"^(?:\s|--[^\n]*\n)+", "", statement)
        if not re.match(r"INSERT\s+INTO\b", body, re.I):
            continue
        tree = parse_sql(body)
        if len(tree) != 1 or not isinstance(tree[0].stmt, ast.InsertStmt):
            raise ValueError("Ожидалась одна команда INSERT.")
        insert = tree[0].stmt
        if (insert.relation.schemaname not in (None, "public") or insert.withClause
                or insert.returningClause or insert.onConflictClause or not insert.selectStmt.valuesLists):
            raise ValueError("Неподдерживаемая форма INSERT.")
        table = insert.relation.relname
        fields = tuple(col.name for col in insert.cols)
        if not fields or len(set(fields)) != len(fields) or columns.setdefault(table, fields) != fields:
            raise ValueError("В выгрузке изменился набор столбцов.")
        for record in insert.selectStmt.valuesLists:
            if len(record) != len(fields) or any(not isinstance(v, ast.A_Const) for v in record):
                raise ValueError("В INSERT разрешены только значения полей.")
            row = []
            for value in record:
                if value.isnull:
                    row.append(None)
                else:
                    row.append(next(getattr(value.val, k) for k in ("sval", "ival", "fval", "boolval") if hasattr(value.val, k)))
            rows[table].append(row)
    if not rows or "users" not in rows:
        raise ValueError("В выгрузке не найдены данные сайта FamQ.")
    return columns, rows


def load_table(db, table, columns, records):
    target = sql.Identifier(table)
    fields = sql.SQL(", ").join(map(sql.Identifier, columns))
    keys = [row[0] for row in db.execute("""
        SELECT a.attname FROM pg_index i
        CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k(n, pos)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n
        WHERE i.indrelid = to_regclass(%s) AND i.indisprimary ORDER BY k.pos
    """, (target.as_string(db),))]
    if not keys or not set(keys).issubset(columns):
        raise ValueError(f"Не найден первичный ключ таблицы {table}.")
    db.execute(sql.SQL("CREATE TEMP TABLE import_rows ON COMMIT DROP AS SELECT {} FROM {} WITH NO DATA").format(fields, target))
    with db.cursor().copy(sql.SQL("COPY import_rows ({}) FROM STDIN").format(fields)) as copy:
        for row in records:
            copy.write_row(row)
    updates = [sql.SQL("{} = excluded.{}").format(sql.Identifier(c), sql.Identifier(c)) for c in columns if c not in keys]
    conflict = sql.SQL("DO UPDATE SET {}").format(sql.SQL(", ").join(updates)) if updates else sql.SQL("DO NOTHING")
    db.execute(sql.SQL("INSERT INTO {} ({}) SELECT {} FROM import_rows ON CONFLICT ({}) {}").format(
        target, fields, fields, sql.SQL(", ").join(map(sql.Identifier, keys)), conflict))
    db.execute("DROP TABLE import_rows")


def restore(path, url, apply):
    columns, rows = read_rows(path)
    rows.pop("_londo_startup_migrations", None)
    with psycopg.connect(url) as db:
        db.execute("SELECT pg_advisory_xact_lock(116, 761)")
        target = defaultdict(set)
        for name, field in db.execute("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'"):
            target[name].add(field)
        if "_prisma_migrations" not in target or "roster_checkpoints" not in target:
            raise ValueError("Сначала примените миграции этой версии сайта.")
        if any(t.startswith("_") or t not in target or not set(columns[t]).issubset(target[t]) for t in rows):
            raise ValueError("Набор таблиц или полей выгрузки отличается от текущей схемы.")
        bootstrap = {"roulette_settings": ("id", "global"), "roulette_prizes": ("id", "default-nothing"),
                     "family_notification_settings": ("family", "MEMPHIS")}
        for table in sorted(target):
            if table == "_prisma_migrations":
                continue
            query = sql.SQL("SELECT 1 FROM {}").format(sql.Identifier(table))
            args = ()
            if table in bootstrap:
                field, permitted = bootstrap[table]
                query += sql.SQL(" WHERE {} <> %s").format(sql.Identifier(field))
                args = (permitted,)
            if db.execute(query + sql.SQL(" LIMIT 1"), args).fetchone():
                raise ValueError("Для восстановления нужна отдельная новая база без пользовательских данных.")
        dependencies = defaultdict(set)
        for child, parent in db.execute("""SELECT c.relname, p.relname FROM pg_constraint k
            JOIN pg_class c ON c.oid=k.conrelid JOIN pg_class p ON p.oid=k.confrelid
            WHERE k.contype='f' AND k.conrelid <> k.confrelid"""):
            dependencies[child].add(parent)
        pending = set(rows)
        while pending:
            ready = sorted(t for t in pending if not dependencies[t] & pending)
            if not ready:
                raise ValueError("В выгрузке обнаружен цикл внешних ключей.")
            for table in ready:
                load_table(db, table, columns[table], rows[table])
                pending.remove(table)
        for table, records in rows.items():
            n = db.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))).fetchone()[0]
            if n != len(records):
                raise ValueError(f"Количество строк после восстановления отличается для {table}.")
        if not apply:
            db.rollback()
        return len(rows), sum(map(len, rows.values()))


def verify(path, url):
    columns, rows = read_rows(path)
    rows.pop("_londo_startup_migrations", None)

    def source(table, fields):
        if table not in rows:
            return []
        indexes = [columns[table].index(field) for field in fields]
        return [tuple(row[i] for i in indexes) for row in rows[table]]

    def check(actual, expected, label):
        if actual != expected:
            raise ValueError(f"Расхождение при сверке: {label}.")

    def active_flag(value):
        flag = str(value).strip().lower()
        if flag in ("t", "true", "1", "yes", "y", "on"):
            return True
        if flag in ("f", "false", "0", "no", "n", "off"):
            return False
        raise ValueError("Некорректное значение family_memberships.active.")

    statuses = dict(source("family_applications", ("id", "status")))
    memberships = {(user, family, active_flag(active)) for user, family, active in
                   source("family_memberships", ("discord_user_id", "family", "active"))}
    profiles = {user: (Decimal(balance), int(seconds), int(xp)) for user, balance, seconds, xp in
                source("voice_profiles", ("discord_user_id", "balance", "total_voice_seconds", "xp"))}
    active_users = {user for user, _, active in memberships if active}
    eligible = active_users.intersection(profiles)
    with psycopg.connect(url) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        db.execute("SET LOCAL search_path TO pg_catalog, public")
        for table, records in rows.items():
            query = sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier("public", table))
            check(db.execute(query).fetchone()[0], len(records), table)
        check(dict(db.execute("SELECT id, status FROM public.family_applications")), statuses, "статусы заявок")
        check(set(db.execute("SELECT discord_user_id, family, active FROM public.family_memberships")),
              memberships, "участники и семьи")
        saved_profiles = db.execute("SELECT discord_user_id, balance, total_voice_seconds, xp FROM public.voice_profiles")
        check({user: (balance, seconds, xp) for user, balance, seconds, xp in saved_profiles},
              profiles, "балансы, голосовые секунды и XP по участникам")
        for first, second, index in [("balance", "total_voice_seconds", 0), ("total_voice_seconds", "balance", 1)]:
            expected = sorted(eligible, key=lambda user: (-profiles[user][index], -profiles[user][1-index], user))[:10]
            query = sql.SQL("""
                SELECT p.discord_user_id FROM public.voice_profiles p
                WHERE EXISTS (SELECT 1 FROM public.family_memberships m WHERE m.discord_user_id=p.discord_user_id AND m.active)
                ORDER BY p.{} DESC, p.{} DESC, p.discord_user_id COLLATE "C" LIMIT 10
            """).format(sql.Identifier(first), sql.Identifier(second))
            check([r[0] for r in db.execute(query)], expected, f"топ-10 {first}")
    print(f"Таблиц с данными {len(rows)}, строк {sum(map(len, rows.values()))}.")
    print(f"Заявок {len(statuses)}, по статусам {dict(sorted(Counter(statuses.values()).items()))}.")
    print(f"Активных участников {len(active_users)}, профилей голосовой статистики {len(profiles)}.")
    print(f"Баланс {sum((v[0] for v in profiles.values()), Decimal(0)):.4f}, "
          f"голосовых секунд {sum(v[1] for v in profiles.values())}, XP {sum(v[2] for v in profiles.values())}.")
    print(f"Оба топ-10 совпали с выгрузкой. Участников в каждом рейтинге: {min(10, len(eligible))}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", nargs="?", type=Path, default=Path("/backup.sql"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--verify", action="store_true", help="Сверить сохранённую базу с выгрузкой в режиме чтения.")
    mode.add_argument("--apply", action="store_true", help="Сохранить данные после проверки.")
    args = parser.parse_args()
    try:
        if args.verify:
            verify(args.file, os.environ["DATABASE_URL"])
        else:
            tables, count = restore(args.file, os.environ["DATABASE_URL"], args.apply)
    except psycopg.Error as error:
        sys.exit(f"Ошибка PostgreSQL {error.sqlstate or 'соединения'}. Таблица {error.diag.table_name or '—'}, ограничение {error.diag.constraint_name or '—'}.")
    except (ValueError, OSError, KeyError, StopIteration) as error:
        sys.exit(str(error))
    except Exception as error:
        sys.exit(f"Не удалось разобрать выгрузку ({type(error).__name__}).")
    if not args.verify:
        action = "Сохранено" if args.apply else "Проверено с откатом транзакции"
        print(f"{action}. Таблиц {tables}, строк {count}.")
