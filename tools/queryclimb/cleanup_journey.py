#!/usr/bin/env python3
"""Interrupt the frozen collector in a disposable PostgreSQL instance on the harness port."""
import json
from pathlib import Path
import subprocess
import sys
import time

binary, evidence = sys.argv[1:]
root = Path(evidence).resolve()
root.mkdir(parents=True)
fixture = root / 'fixture'
api = fixture / 'services/tadoku-api'
for folder in ('sql/probe', 'generated/sqlc/probe', 'migrations'):
    (api / folder).mkdir(parents=True)
(api / 'migrations/001_fixture.up.sql').write_text('create table sample(id int);')
query = '-- name: Pause :one\nselect 1 from pg_sleep(10);'
(api / 'sql/probe/pause.sql').write_text(query)
(api / 'generated/sqlc/probe/pause.go').write_text('package probe\nconst pause = `' + query + '`')
cases = root / 'cases.json'
cases.write_text(json.dumps([dict(query='probe.Pause', name='pause', tenant='test')]))
empty = root / 'empty.json'
empty.write_text('[]')
command = [binary, '--root', str(fixture)]
image = 'postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328'
container = subprocess.check_output([
    'docker', 'run', '--rm', '-d', '-p', '127.0.0.1:55436:5432', '-e', 'POSTGRES_PASSWORD=queryclimb',
    image, '-c', 'shared_preload_libraries=pg_stat_statements'], text=True).strip()


def sql(statement, database='postgres'):
    return subprocess.check_output(['docker', 'exec', container, 'psql', '-XqAt', '-U', 'postgres',
                                    '-v', 'ON_ERROR_STOP=1', '-d', database, '-c', statement], text=True).strip()


def databases():
    return dict(row.split('|') for row in sql(
        "select datname, oid from pg_database where starts_with(datname, 'qc_')").splitlines())


def run(*args):
    subprocess.run([*command, *args], check=True, timeout=45)


def interrupt(phase, wait_for, count, args=('baseline', '--cases', str(cases))):
    before = databases()
    with (root / (phase + '.log')).open('w') as log, subprocess.Popen(
            [*command, *args], stdout=log, stderr=log) as process:
        try:
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                assert process.poll() is None, (root / (phase + '.log')).read_text()
                if sql("select count(*) from pg_stat_activity where application_name='query-climb' "
                       "and wait_event='PgSleep' and query ilike '%" + wait_for + "%'") == '1':
                    break
                time.sleep(0.1)
            else:
                raise TimeoutError(phase)
            active = databases()
            copies = active.keys() - before.keys()
            assert len(copies) == count, active
            assert all(name.startswith('qc_attempt_') for name in copies)
            # A second collector cannot start recovery while this one still holds the harness lock.
            try:
                subprocess.run([*command, 'baseline', '--cases', str(empty)], timeout=1)
            except subprocess.TimeoutExpired:
                pass
            else:
                raise AssertionError('another run passed the lock')
            assert process.poll() is None and databases() == active
        finally:
            if process.poll() is None:
                process.kill()
    # A killed client leaves pg_sleep running on this disposable server until its next socket write.
    sql("select pg_cancel_backend(pid) from pg_stat_activity where application_name='query-climb' "
        "and wait_event='PgSleep'")
    assert databases() == active
    return sorted(copies)


try:
    for _ in range(100):
        if subprocess.run(['docker', 'exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'],
                          stdout=subprocess.DEVNULL).returncode == 0:
            break
        time.sleep(0.1)
    else:
        raise TimeoutError('disposable PostgreSQL did not start')
    run('init')
    for name in ('qc_attempt_page_journey', 'qc_attempt_identity_journey', 'qc_attempt_probe_0123456789abcdef'):
        run('clone', 'qc_schema', name)
    keep = databases()
    sql("""create function pause_clone() returns event_trigger language plpgsql as $$
           begin perform pg_sleep(10); end $$;
           create event trigger pause on ddl_command_start when tag in ('ALTER TABLE')
           execute function pause_clone()""", 'qc_schema')
    interrupted, = interrupt('clone', 'alter table', 1)
    sql('drop event trigger pause', 'qc_schema')
    run('baseline', '--cases', str(empty))
    after_clone = databases()
    replaced, supplied, stale = interrupt('measurement', 'pg_sleep', 3)
    sql(f'alter database {replaced} rename to qc_saved')
    run('clone', 'qc_schema', replaced)
    keep.update({name: oid for name, oid in databases().items() if name in (replaced, 'qc_saved', supplied)})
    run('baseline', '--candidate-name', supplied, '--cases', str(empty))
    after_measurement = databases()
    run('baseline', '--cases', str(empty))
    assert interrupted not in after_clone and stale not in after_measurement, (
        'leftovers after clone and measurement', interrupted in after_clone, stale in after_measurement)
    assert after_measurement == keep and databases() == keep, ('protected database changed', databases())
    # The attempt's main comparison and SQL generator use the same synthetic fixture.
    (fixture / 'scripts').mkdir()
    generator = fixture / 'scripts/generate-sqlc.sh'
    generator.write_text('#!/bin/sh\ncp pause.go services/tadoku-api/generated/sqlc/probe/\n')
    generator.chmod(0o755)
    (fixture / 'pause.go').write_bytes((api / 'generated/sqlc/probe/pause.go').read_bytes())
    for args in (['init', '-q', '-b', 'main'], ['add', 'services'],
                 ['-c', 'user.name=fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fixture'],
                 ['remote', 'add', 'origin', str(fixture)]):
        subprocess.run(['git', *args], cwd=fixture, check=True)
    changed, other = interrupt('attempt', 'pg_sleep', 2, [
        'attempt', '--candidate-root', str(fixture), '--target', 'probe.Pause', '--output', str(root / 'attempt'),
        '--templates', 'qc_schema,qc_schema', '--cases', f'{cases},{cases}', '--aa-calibration', f'{empty},{empty}'])

    sql(f'alter database {changed} owner to postgres')
    keep[changed] = databases()[changed]
    run('baseline', '--cases', str(empty))
    assert databases() == keep, ('changed owner or uncollected copies', databases())
    # Keep both renames uncommitted while recovery reads the old identity. Commit
    # only once its DROP is waiting for the database lock, forcing a name lookup again.
    racing = interrupt('swap', 'pg_sleep', 3)[0]
    run('clone', 'qc_schema', 'qc_spare')
    before = databases()
    with subprocess.Popen(['docker', 'exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres',
                           '-v', 'ON_ERROR_STOP=1'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as db:
        print(f'begin; alter database {racing} rename to qc_moved; alter database qc_spare rename to {racing}; '
              "select 'locked';", file=db.stdin, flush=True)
        assert db.stdout.readline().strip() == 'locked'
        with subprocess.Popen([*command, 'baseline', '--cases', str(empty)]) as collector:
            try:
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    assert collector.poll() is None
                    if sql("select count(*) from pg_stat_activity where application_name='query-climb' "
                           f"and wait_event_type='Lock' and query ilike 'drop database %{racing}%'") == '1':
                        break
                    time.sleep(0.1)
                else:
                    raise TimeoutError('recovery did not wait for the swap')
                db.communicate('commit;\n', timeout=5)
                assert db.returncode == 0 and collector.wait(timeout=45) == 0
            finally:
                if collector.poll() is None:
                    collector.kill()
    keep.update({racing: before['qc_spare'], 'qc_moved': before[racing]})
    assert databases() == keep, ('replacement during cleanup lost', racing, databases())
    (root / 'summary.json').write_text(json.dumps(dict(
        binary=binary, image=image, interrupted=[interrupted, stale, other], preserved=keep), indent=2))
    print('PASS interrupted clone, measurement and attempt, concurrent swap, journeys and supplied candidate')
finally:
    subprocess.run(['docker', 'stop', '--timeout', '5', container], check=True)
