#!/usr/bin/env python3
"""Run on a quiet host with a qc_t1 template. Pass the baseline checkout and a new evidence directory."""
import json
from pathlib import Path
import shutil
import subprocess
import sys

baseline, out = (Path(arg).resolve() for arg in sys.argv[1:])
candidate = out / 'candidate'
candidate.mkdir(parents=True)
shutil.copytree(Path(__file__).resolve().parents[1], candidate / 'tools/perf')
api = Path('services/tadoku-api')
for directory in ['migrations', 'sql/jobqueue', 'generated/sqlc/jobqueue']:
    shutil.copytree(baseline / api / directory, candidate / api / directory)

# A rename leaves one query missing on each side. Change one result column for
# the next case, then mask that column so the last case can still be timed.
for file in ['sql/jobqueue/jobqueue.sql', 'generated/sqlc/jobqueue/jobqueue.sql.go']:
    path = candidate / api / file
    sql = path.read_text().replace('-- name: UnsupportedStats ', '-- name: RenamedStats ')
    head, name, tail = sql.partition('-- name: Stats :one\n')
    assert name and ' as pending,' in tail
    path.write_text(head + name + tail.replace(' as pending,', ' + 1 as pending,', 1))

stats = dict(query='jobqueue.Stats', tenant='tadoku/prod', args=['climb.work.v1', 'worker'])
cases = [
    dict(stats, query='jobqueue.RenamedStats', name='added', args=['{}', 'worker']),
    dict(stats, query='jobqueue.UnsupportedStats', name='removed', args=['{}', 'worker']),
    dict(stats, name='changed'),
    dict(stats, name='comparable', mask_columns=[0]),
]
(candidate / 'tools/perf/sql/cases-1x.json').write_text(json.dumps(cases))
for args in [['init', '-q'], ['add', '.'], ['commit', '-qm', 'SQL case fixture']]:
    subprocess.run(['git', *args], cwd=candidate, check=True)

run = out / 'run'
with (out / 'run.log').open('w') as log:
    result = subprocess.run(['tools/perf/run.sh', 'sql', '--baseline', baseline, '--sql-scale', '1', '--out', run],
                            cwd=candidate, stdout=log, stderr=subprocess.STDOUT)
assert result.returncode == 1, result.returncode
measures = json.loads((run / 'perf-result.json').read_text())['suites'][0]['measures']
assert len(measures) == len(cases), measures
report = (run / 'report.html').read_text()
for measure, reason in zip(measures, ['missing from baseline', 'missing from candidate', 'results differ']):
    assert measure['verdict'] == 'inconclusive' and reason in measure['reason'], measure
    assert measure['reason'] in report, measure
assert measures[-1]['verdict'] in ('pass', 'regress'), measures[-1]
print('PASS: three case errors, a later comparison and exit 1')
