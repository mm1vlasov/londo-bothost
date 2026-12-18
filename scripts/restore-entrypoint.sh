#!/bin/sh
set -eu
pip install --quiet --no-cache-dir --disable-pip-version-check --target /tmp/famq-import 'pglast==8.9' 'psycopg[binary]==3.3.9'
exec env PYTHONPATH=/tmp/famq-import python /restore.py "$@"
