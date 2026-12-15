#!/usr/bin/env python3
import copy
import json
import math
import pathlib
import random
import subprocess
import sys

binary, evidence = sys.argv[1:]
out = pathlib.Path(evidence)
out.mkdir(parents=True, exist_ok=True)

# Failure modes: missing or A/B-disguised calibration; wrong/missing/duplicate cases or scales; malformed or
# pre-E2 raw samples; A/A bias ignored in acceptance; shared drift or a host step counted as noise; a slow
# minority of candidate batches or in-run probes hidden by a median; regressions and A/A runs accepted.
query = 'target.Read'
metric = dict(query=query, case='qualified', fingerprint='same', rows_processed=10,
              shared_buffers=10, temp_buffers=0)


def collect(seed, ratio=1.0, batches=35, sigma=0.01, drift=0.0, step=1.0, slow_candidate=(), slow_probe=(),
            aa=False, case='qualified'):
    """Evidence shaped like the collector's: 31 probe pairs, then per batch an alternating A/B pair and an
    in-run probe, every slot sharing one host drift. ratio may be a function of the batch index."""
    rng = random.Random(seed)
    slots = 0

    def slot(factor):
        nonlocal slots
        slots += 1
        host = (1 + drift * slots / 3) * (step if slots > 62 + 1.5 * batches else 1)
        return 20 * factor * host * math.exp(rng.gauss(0, sigma))

    probe = [[], []]
    for _ in range(31):
        probe[0].append(slot(1))
        probe[1].append(slot(1))
    sample = dict(query=query, case=case, aa_control=aa, probe_ms=probe,
                  baseline_ms=[], candidate_ms=[], in_run_probe_ms=[])
    for n in range(batches):
        effect = ratio(n) if callable(ratio) else ratio
        pair = {}
        for side in ((0, 1) if n % 2 == 0 else (1, 0)):
            pair[side] = slot(1 if side == 0 else (3 if n in slow_candidate else effect))
        sample['baseline_ms'].append(pair[0])
        sample['candidate_ms'].append(pair[1])
        sample['in_run_probe_ms'].append(slot(3 if n in slow_probe else 1))
    return sample


aa = collect(1, aa=True)
ab = collect(2, ratio=0.90)
checks = []


def run(name, calibration=((aa,),), timing=ab, expected=False, reason=None):
    folder = out / name
    folder.mkdir()
    timings = timing if isinstance(timing, list) else [timing]
    metrics = [dict(metric, case=t['case']) for t in timings]
    for filename, value in [('metrics.json', metrics), ('latency.json', timings)]:
        (folder / filename).write_text(json.dumps(value))
    command = [binary, 'gate', '--mode', 'candidate', '--target', query,
               '--baseline', str(folder / 'metrics.json'), '--candidate', str(folder / 'metrics.json'),
               '--latency', str(folder / 'latency.json'), '--output', str(folder / 'gate.json')]
    if calibration is not None:
        files = []
        for scale, samples in enumerate(calibration):
            path = folder / ('aa-' + str(scale) + '.json')
            path.write_text(json.dumps(samples))
            files.append(str(path))
        command += ['--aa-calibration', ','.join(files)]
    result = subprocess.run(command, capture_output=True, text=True)
    log = result.stdout + result.stderr
    if (folder / 'gate.json').exists():
        log += (folder / 'gate.json').read_text()
    (folder / 'command.json').write_text(json.dumps(command))
    (folder / 'output.log').write_text(log)
    checks.append(dict(name=name, exit=result.returncode, expected=expected, reason=reason))
    (out / 'checks.json').write_text(json.dumps(checks, indent=2))
    assert (result.returncode == 0) == expected, (name, log)
    assert reason is None or reason in log, (name, reason, log)


run('missing-aa', calibration=None)
run('matched-raw-aa', expected=True)
old_format = {k: v for k, v in aa.items() if k != 'in_run_probe_ms'} | dict(batch_noise=[0] * 35)
for field, value, reason in [
        ('aa_control', False, 'does not match'), ('query', 'other.Read', 'does not match'),
        ('case', 'other', 'does not match'), ('baseline_ms', aa['baseline_ms'][:14], 'fewer than 15'),
        ('candidate_ms', [0] * 35, 'invalid latency sample'),
        ('probe_ms', [aa['probe_ms'][0][:5], aa['probe_ms'][1][:6]], 'probe needs at least 6 pairs'),
        ('probe_ms', [aa['probe_ms'][0][:5], aa['probe_ms'][1][:5]], 'probe needs at least 6 pairs'),
        ('probe_ms', [aa['probe_ms'][0][:7], aa['probe_ms'][1][:6]], 'missing raw noise samples'),
        ('in_run_probe_ms', aa['in_run_probe_ms'][:34], 'in_run_probe_ms'),
        ('in_run_probe_ms', [-1] * 35, 'invalid latency sample'),
        ('candidate_ms', collect(3, sigma=0.15)['candidate_ms'], 'pair spread'),
        ('candidate_ms', [v * 1.2 for v in aa['baseline_ms']], 'bias bound')]:
    changed = copy.deepcopy(aa)
    changed[field] = value
    run('invalid-' + field + '-' + str(len(checks)), calibration=((changed,),), reason=reason)
run('pre-e2-evidence', calibration=((old_format,),), reason='in_run_probe_ms')
run('missing-case', calibration=((),))
run('duplicate-case', calibration=((aa, aa),))
run('extra-case', calibration=((aa, dict(aa, case='extra')),))
run('wrong-scale', calibration=((), (aa,)))
run('extra-empty-scale', calibration=((aa,), ()))
run('malformed-json-shape', calibration=({'invalid': 1},))
# Stored claims cannot hide A/A bias: a 6% biased A/A sets a 6%+ margin, which a 5% gain cannot clear.
biased_aa = dict(collect(4, ratio=1.06, aa=True), noise=0)
run('aa-bias-raises-margin', calibration=((biased_aa,),), timing=collect(5, ratio=0.95),
    reason='improvement not proven')
run('improvement-clears-aa-margin', calibration=((biased_aa,),), timing=collect(6, ratio=0.85), expected=True)
run('regression-rejected', timing=collect(7, ratio=1.05), reason='case latency regressed')
run('aa-as-candidate-rejected', timing=collect(8), reason='improvement not proven')
run('midrun-ab-corruption', timing=collect(9, ratio=lambda n: 0.75 if n < 17 else 1.05),
    reason='pair spread')
# Drift shared by every clone cancels in the pairs and the in-run probe guard.
run('shared-drift-cancels', calibration=((collect(10, drift=0.02, aa=True),),),
    timing=collect(11, ratio=0.90, drift=0.02), expected=True)
run('host-step-cancels', calibration=((collect(12, step=1.3, aa=True),),),
    timing=collect(13, ratio=0.90, step=1.3), expected=True)
# One 3x batch is tolerated; a slow sixth of the batches or a third of the in-run probes is not.
run('single-slow-batch-tolerated', timing=collect(14, ratio=0.90, slow_candidate={17}), expected=True)
run('slow-minority-candidate-rejected', timing=collect(15, ratio=0.90, slow_candidate={2, 8, 14, 20, 26, 32}),
    reason='case total time exceeds its paired interval')
run('slow-minority-probes-rejected', timing=collect(16, ratio=0.90, slow_probe=set(range(0, 35, 3))),
    reason='host spread')
# A candidate faster in every batch passes however uneven the gain, though its total is above its interval.
run('uneven-speedup-accepted', timing=collect(36, ratio=lambda n: 0.7 if n % 7 == 0 else 0.5), expected=True)
# Intervals stay one-sided: a gain in half the batches is not proven, an A/A that reached 0.88 sets a 12%+ margin,
# and equal per-batch differences still trim two distinct pairs from the total.
run('half-batch-gain-not-proven', timing=collect(17, ratio=lambda n: 0.94 if n < 18 else 1.0, sigma=0.002),
    reason='improvement not proven')
run('asymmetric-aa-margin', calibration=((collect(18, ratio=lambda n: 0.88 if n < 12 else 1.0, sigma=0.002,
                                                  aa=True),),),
    timing=collect(19, ratio=0.92, sigma=0.002), reason='improvement not proven')
equal = dict(collect(21, batches=15, sigma=0), baseline_ms=[1000] + [20] * 14, candidate_ms=[990] + [10] * 14)
run('equal-differences-trim-two-pairs', timing=equal, expected=True)
# Several target cases pool in quadrature: one 20% faster case carries two unchanged ones, but a hidden 15%
# regression in one case fails on its own.
suite_aa = tuple(collect(20 + i, aa=True, case=c) for i, c in enumerate('abc'))
run('suite-gain-on-one-of-three', calibration=(suite_aa,), expected=True,
    timing=[collect(30, ratio=0.80, case='a'), collect(31, case='b'), collect(32, case='c')])
run('suite-hidden-regression-rejected', calibration=(suite_aa,), reason='0/target.Read/b: case latency regressed',
    timing=[collect(33, ratio=0.70, case='a'), collect(34, ratio=1.15, case='b'), collect(35, case='c')])
(out / 'summary.json').write_text(json.dumps(dict(status='passed', binary=binary, checks=len(checks),
    boundary='Real CLI with seeded collector-model latency samples; no timed batches executed.'), indent=2))
print('PASS: required raw A/A calibration, scope and E2 noise gate decisions')
