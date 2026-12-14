// One self-contained HTML page per run: verdicts first, then each measure with its change and noise, then how it ran.
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const order = { regress: 0, inconclusive: 1, pass: 2 }

function format(value, unit) {
  if (!Number.isFinite(value)) return '–'
  if (unit === 's') return `${(value * 1000).toFixed(0)} ms`
  if (unit === 'ms') return `${value.toFixed(2)} ms`
  if (unit === 'bytes') return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)} MiB` : `${(value / 1024).toFixed(1)} KiB`
  return `${Math.abs(value) >= 100 ? Math.round(value) : Number(value.toPrecision(3))} ${escape(unit)}`
}

export function report(result) {
  const rows = result.suites.flatMap(s => [
    ...(s.error ? [{ suite: s.suite, id: s.suite, name: `suite failed: ${s.error}`, verdict: 'inconclusive' }] : []),
    ...s.measures.map(m => ({ suite: s.suite, ...m })),
  ]).sort((a, b) => order[a.verdict] - order[b.verdict] || a.id.localeCompare(b.id))
  const count = verdict => rows.filter(r => r.verdict === verdict).length
  const pct = x => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '–')
  const change = r => (Number.isFinite(r.ratio) ? pct(r.ratio - 1)
    : Number.isFinite(r.baseline) && r.baseline ? pct(r.value / r.baseline - 1) : '–')
  const row = r => `<tr class="${escape(r.verdict)}"><td>${escape(r.verdict)}</td><td>${escape(r.id)}</td><td>${escape(r.name)}</td>
<td class="n">${format(r.value, r.unit)}</td><td class="n">${format(r.baselineValue ?? r.baseline, r.unit)}</td>
<td class="n">${change(r)}</td><td class="n">${pct(r.noise)}</td><td>${escape(r.reason)}</td></tr>`

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tadoku perf run ${escape(result.revision.slice(0, 9))}</title><style>
:root { color-scheme: light; --bg: var(--background, #fff); --fg: var(--foreground, #111827); --muted: var(--muted-foreground, #5b6474);
  --line: var(--border, #dde2ea); --ok: #15803d; --warn: #a35a05; --bad: #b42318; }
@media (prefers-color-scheme: dark) { :root { color-scheme: dark; --bg: var(--background, #0f141b); --fg: var(--foreground, #e7ebf1);
  --muted: var(--muted-foreground, #9aa4b4); --line: var(--border, #2a3340); --ok: #7fe0a6; --warn: #ffcf73; --bad: #ff958c; } }
html, body { background: var(--bg); }
body { font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: var(--fg);
  max-width: 72rem; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 1.5rem; } h2 { font-size: 1.15rem; margin-top: 2rem; }
.scroll { overflow-x: auto; } table { border-collapse: collapse; width: 100%; font-size: 13px; }
td, th { padding: .3rem .5rem; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr.regress td:first-child { color: var(--bad); font-weight: 600; } tr.inconclusive td:first-child { color: var(--warn); font-weight: 600; }
tr.pass td:first-child { color: var(--ok); } .muted { color: var(--muted); }
code { font: 13px ui-monospace, "SF Mono", Menlo, Consolas, monospace; overflow-wrap: anywhere; }
</style></head><body>
<h1>Tadoku perf run</h1>
<p><strong>${count('regress')} regress, ${count('inconclusive')} inconclusive, ${count('pass')} pass.</strong>
An inconclusive measure is not green.</p>
<div class="scroll"><table><thead><tr><th>Verdict</th><th>ID</th><th>Measure</th><th>Value</th><th>Baseline</th><th>Change</th><th>Noise</th><th>Reason</th></tr></thead>
<tbody>${rows.map(row).join('\n')}</tbody></table></div>
<h2>How this ran</h2>
<p><code>${escape(result.command)}</code></p>
<p>Revision <code>${escape(result.revision)}</code>${result.baselineRevision ? `, baseline <code>${escape(result.baselineRevision)}</code>` : ', no baseline: timed measures are A/A'}.
${escape(result.startedAt)} to ${escape(result.finishedAt)}.</p>
<ul>${result.suites.map(s => `<li>${escape(s.suite)}: ${escape(s.environment ?? 'did not run')}${s.dataset ? `; ${escape(s.dataset)}` : ''}</li>`).join('')}</ul>
<h2>Limits</h2>
<ul>${result.suites.flatMap(s => s.limits ?? []).map(l => `<li>${escape(l)}</li>`).join('')}</ul>
<p class="muted">Raw samples are in the run's artifact beside perf-result.json, so any verdict can be recomputed.</p>
</body></html>
`
}
