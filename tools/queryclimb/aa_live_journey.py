#!/usr/bin/env python3
import json
import pathlib
import subprocess
import sys

binary, root, evidence, template, case_file = sys.argv[1:]
out = pathlib.Path(evidence)
out.mkdir(parents=True, exist_ok=True)

# Failure modes: the real collector cannot finish two A/A runs on a quiet host under the 15% spread ceiling;
# collector output lacks the raw series the gate recomputes; an A/A run fed to the gate as a candidate passes.
cases = [c for c in json.loads(pathlib.Path(case_file).read_text()) if not c.get('include_rows')]
assert cases, 'no timed cases'
timed_cases = out / 'cases.json'
timed_cases.write_text(json.dumps(cases))
runs = []
for name in ['aa-1', 'aa-2']:
    output = out / (name + '.json')
    command = [binary, '--root', root, 'baseline', '--name', template, '--cases', str(timed_cases),
               '--output', str(output)]
    result = subprocess.run(command, capture_output=True, text=True)
    (out / (name + '.log')).write_text(result.stdout + result.stderr)
    assert result.returncode == 0, (name, result.stderr[-2000:])
    samples = json.loads(output.read_text())
    assert len(samples) == len(cases), (name, len(samples))
    for sample in samples:
        n = len(sample['baseline_ms'])
        assert sample['aa_control'] and n >= 15, sample['case']
        assert len(sample['candidate_ms']) == n and len(sample['in_run_probe_ms']) == n, sample['case']
        assert len(sample['probe_ms'][0]) == len(sample['probe_ms'][1]) == 31, sample['case']
        assert 0 <= sample['noise'] <= 0.15, (sample['case'], sample['noise'])
    runs.append(output)

targets = sorted({c['query'] for c in cases})
gates = []
for target in targets:
    subset = out / ('metrics-' + target + '.json')
    subset.write_text(json.dumps([dict(query=c['query'], case=c['name'], fingerprint='aa')
                                  for c in cases if c['query'] == target]))
    latency = {}
    for path in runs:
        latency[path] = out / (path.stem + '-' + target + '.json')
        latency[path].write_text(json.dumps([s for s in json.loads(path.read_text()) if s['query'] == target]))
    gate = out / ('gate-' + target + '.json')
    command = [binary, 'gate', '--mode', 'candidate', '--target', target, '--baseline', str(subset),
               '--candidate', str(subset), '--aa-calibration', str(latency[runs[0]]),
               '--latency', str(latency[runs[1]]), '--output', str(gate)]
    result = subprocess.run(command, capture_output=True, text=True)
    (out / ('gate-' + target + '.log')).write_text(result.stdout + result.stderr)
    assert gate.exists(), (target, result.stdout + result.stderr)
    verdict = json.loads(gate.read_text())
    assert result.returncode != 0 and not verdict['pass'], (target, 'A/A accepted as an improvement')
    failures = verdict['failures']
    assert any('improvement not proven' in f for f in failures), (target, failures)
    assert not any('spread' in f or 'regressed' in f for f in failures), (target, failures)
    gates.append(dict(target=target, margin=verdict['aa_margin'], ratio=verdict['latency_ratio'],
                      upper=verdict['latency_ratio_upper'], total=verdict['total_time_ratio']))

(out / 'summary.json').write_text(json.dumps(dict(status='passed', binary=binary, template=template,
    cases=len(cases), noise=[[s['noise'] for s in json.loads(p.read_text())] for p in runs], gates=gates,
    boundary='Real collector and gate on the query-climb PostgreSQL; both sides time the same SQL.'), indent=2))
print('PASS: two live A/A runs stay under the spread ceiling and an A/A candidate is not accepted')
