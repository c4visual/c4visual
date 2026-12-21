# CI-only `dbt parse` of the dbt export's fixture project (ADR-0016, updates 2026-11-29 and
# 2026-11-30). Nothing of it enters C4visual's image, the CLI, the VS Code extension
# or a release asset. dbt Labs' official dbt-core image, pinned by its index digest (Dependabot
# proposes new digests); it carries no adapter, so one pinned install adds dbt-postgres (parsing
# needs a profile and an adapter, never a connection). dbt-core's minor follows the export's
# DBT_SUPPORTED_RANGE (packages/context-pack): the fixture's require-dbt-version refuses another.
FROM ghcr.io/dbt-labs/dbt-core:1.12.7@sha256:a8d6fdd2ae1ac163fdccd42b70df7ece57cacefa56d088f752d182731225614e
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --no-deps --require-hashes --disable-pip-version-check --requirement /tmp/requirements.txt \
    && pip check \
    && rm /tmp/requirements.txt
# Usage reporting off by every switch dbt has (the fixture's dbt_project.yml sets the flag too).
ENV DO_NOT_TRACK=1 DBT_SEND_ANONYMOUS_USAGE_STATS=false
