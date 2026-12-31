import { useQuery } from '@tanstack/react-query'
import { useHydrated } from '@tanstack/react-router'
import type { ImmersionLogConfigurationOptions, ImmersionScoringRule, ImmersionScoringRuleSet } from 'api-client'
import { Button, EmptyState, Flash, Modal, PageHeader, SectionHeading, StatusTag, Surface, buttonClassName, prose } from 'paper-ui'
import { contestsHref } from '../lib/contests'
import { rateFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { contestScoringQuery, useChangeScoring, type RuleSetChange } from '../lib/scoring'
import { useLoginUrl } from '../lib/session'
import { AppLink, renderLink } from './router-link'
import { useContestActionSuccess } from './contest-action'
import { ManualTable } from './ManualPage'
import { RuleSetForm } from './RuleSetForm'
import { scoringFailures } from './scoring-failures'

/**
 * A contest's scoring rule-set versions for an administrator, who can draft, publish and activate versions until the
 * contest's first UTC day.
 */
/** `today` is the UTC date from the route's loader, so the server and the browser lock the same rule sets. */
export function ContestScoring({ contestId, viewerId, today }: { contestId: string; viewerId: string; today: string }) {
  const links = useLinks()
  const loginUrl = useLoginUrl()
  const scoringQuery = useQuery(contestScoringQuery(contestId, viewerId))
  const result = scoringQuery.data

  if (!result?.ok) {
    switch (result?.reason) { // incomplete-switches: ContestScoring
      case 'not-found':
        return (
          <EmptyState
            headingLevel={1}
            title="Contest not found"
            description="This contest does not exist or has been removed."
            actions={<AppLink className={buttonClassName({ variant: 'outline' })} href={contestsHref.official()}>Browse contests</AppLink>}
          />
        )
      case 'signed-out':
        return (
          <EmptyState
            headingLevel={1}
            title="Your session ended"
            description="Log in again to manage contest scoring."
            actions={<a className={buttonClassName()} href={loginUrl}>Log in</a>}
          />
        )
      default:
        return (
          <EmptyState
            headingLevel={1}
            title="Scoring rules unavailable"
            actions={(
              <Button loading={scoringQuery.isFetching} onClick={() => void scoringQuery.refetch()}>Try again</Button>
            )}
          />
        )
    }
  }

  const { contest, options, platformRuleSets, contestRuleSets } = result.data
  const locked = today >= contest.contest_start

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Contest scoring"
        className="mb-0"
        backLink={{ href: links.contest(contestId), label: contest.title }}
        renderLink={renderLink}
      />
      {locked ? (
        <Flash variant="information">
          Scoring is locked because this contest has started.{contestRuleSets.length > 0
            ? ' Its rule-set versions are listed below.'
            : <> It uses the <AppLink className="text-link hover:text-link-hover" href={`${links.guide}#media`}>platform defaults</AppLink>.</>}
        </Flash>
      ) : (
        <RuleSetForm
          contestId={contestId}
          viewerId={viewerId}
          options={options}
          platformRuleSets={platformRuleSets}
        />
      )}
      {contestRuleSets.length === 0 && !locked ? <p className="m-0">This contest uses the platform defaults.</p> : null}
      {locked && contestRuleSets.length === 0 ? <section className="grid min-w-0 gap-4 [&>p]:m-0" aria-labelledby="scoring-platform">
        <SectionHeading level={2} id="scoring-platform" title="Rules in effect" />
        {platformRuleSets.filter(ruleSet => ruleSet.active).map(ruleSet => <RuleSetVersion key={ruleSet.id} ruleSet={ruleSet} options={options} change={null} />)}
      </section> : null}
      {contestRuleSets.length === 0 ? null : <section className="grid min-w-0 gap-4 [&>p]:m-0" aria-labelledby="scoring-versions">
        <SectionHeading level={2} id="scoring-versions" title="Rule-set versions" />
        {contestRuleSets.map(ruleSet => (
          <RuleSetVersion
            key={ruleSet.id}
            ruleSet={ruleSet}
            options={options}
            change={locked ? null : { viewerId, contestId, ruleSetId: ruleSet.id }}
          />
        ))}
      </section>}
    </div>
  )
}

/** One version, its rules in priority order, and the next step it allows unless scoring is locked. */
function RuleSetVersion({ ruleSet, options, change }: {
  ruleSet: ImmersionScoringRuleSet
  options: ImmersionLogConfigurationOptions
  change: Omit<RuleSetChange, 'action'> | null
}) {
  const action = change && (ruleSet.status === 'draft' ? 'publish' : ruleSet.active ? null : 'activate')

  return (
    <Surface as="article" className="grid min-w-0 gap-3 p-version wrap-anywhere" aria-labelledby={`version-${ruleSet.id}`}>
      <SectionHeading
        level={3}
        id={`version-${ruleSet.id}`}
        title={`Version ${ruleSet.version}`}
        status={(
          <>
            <StatusTag tone={ruleSet.status === 'draft' ? 'neutral' : 'information'}>
              {ruleSet.status === 'draft' ? 'Draft' : 'Published'}
            </StatusTag>
            {ruleSet.active ? <StatusTag tone="success">Active</StatusTag> : null}
          </>
        )}
        description={ruleSet.scope === 'platform' ? 'Platform defaults' : ruleSet.mode === 'replace'
          ? 'Replaces platform rules. Anything not covered scores zero.'
          : 'Overrides platform rules with a pinned fallback'}
        actions={change && action ? <ConfirmChange change={{ ...change, action }} version={ruleSet.version} /> : null}
      />
      {ruleSet.rules.length ? <RuleTables ruleSetId={ruleSet.id} rules={ruleSet.rules} options={options} /> : (
        <p>
          {ruleSet.mode === 'override'
            ? 'No rules yet. Inputs this version does not cover score with its pinned platform version.'
            : 'No rules: every input scores zero.'}
        </p>
      )}
    </Surface>
  )
}

/**
 * A version's rules by activity: languages against units, as the Guide shows them, then multipliers. Heading IDs name
 * the version, so several versions on one page keep them unique.
 */
function RuleTables({ ruleSetId, rules, options }: {
  ruleSetId: string
  rules: ImmersionScoringRule[]
  options: ImmersionLogConfigurationOptions
}) {
  const activities = [...new Set(rules.map(rule => rule.activity_id))]

  return (
    <div className="grid gap-6">
      {activities.map(activityId => {
        const activity = options.activities.find(activity => activity.id === activityId)?.name ?? `Activity ${activityId}`
        const group = rules.filter(rule => rule.activity_id === activityId)
        const id = `rules-${ruleSetId}-${activityId}`
        const { headers, rows } = rateMatrix(group.filter(rule => !rule.stackable), options)
        const modifiers = group.filter(rule => rule.stackable)
        return (
          <section key={activityId} aria-labelledby={id} className="grid gap-2">
            <h4 id={id} className="m-0 font-body text-base font-semibold">{activity}</h4>
            {rows.length ? <div className={prose()}><ManualTable id={id} headers={headers} rows={rows} onPaper /></div> : null}
            {modifiers.length ? (
              <p className="m-0 text-metadata text-muted">
                Multipliers: {modifiers.map(rule => `${condition(rule, options)} × ${rateFormat.format(rule.rate)}`).join(', ')}
              </p>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

const unitName = (unitKey: string, options: ImmersionLogConfigurationOptions) =>
  options.units.find(unit => unit.unit_key === unitKey)?.name ?? unitKey.replaceAll('_', ' ')

const columnOf = (rule: ImmersionScoringRule, options: ImmersionLogConfigurationOptions) => {
  const unit = rule.unit_key ? unitName(rule.unit_key, options) : rule.score_source === 'duration_minutes' ? 'Minute' : 'Amount'
  if (!rule.tag) return unit
  const tag = rule.tag.replaceAll('_', ' ')
  return `${tag.charAt(0).toUpperCase()}${tag.slice(1)} ${unit.toLowerCase()}`
}

/** Points per unit: one row per language, falling back to the all-languages rate, with default rows merged. */
function rateMatrix(rules: ImmersionScoringRule[], options: ImmersionLogConfigurationOptions) {
  const columns = [...new Map(rules.map(rule => [columnOf(rule, options), rule])).entries()]
  // The API scores with the first matching rule by priority; a rule without a unit, language or tag matches any.
  const byPriority = [...rules].sort((left, right) => left.priority - right.priority)
  const cell = (column: ImmersionScoringRule, language: string | undefined) => {
    const rule = byPriority.find(candidate => candidate.score_source === column.score_source
      && (!candidate.unit_key || candidate.unit_key === column.unit_key)
      && (!candidate.tag || candidate.tag === column.tag)
      && (!candidate.language_code || candidate.language_code === language))
    return rule ? rateFormat.format(rule.rate) : '–'
  }
  const languages = [...new Set(rules.map(rule => rule.language_code).filter((code): code is string => Boolean(code)))]
  const defaults = columns.map(([, column]) => cell(column, undefined))
  const languageRows = languages
    .map(code => [options.languages.find(language => language.code === code)?.name ?? code, ...columns.map(([, column]) => cell(column, code))])
    .filter(row => row.slice(1).join() !== defaults.join())
  const rows = [['All languages', ...defaults], ...languageRows].reduce<string[][]>((merged, row) => {
    const same = merged.find(existing => existing.slice(1).join() === row.slice(1).join())
    if (same) same[0] += `, ${row[0]}`
    else merged.push([...row])
    return merged
  }, [])
  return { headers: ['Points per', ...columns.map(([label]) => label)], rows }
}

/** What a modifier matches: its unit, language and tag, for example `Page · Japanese · manga`. */
function condition(rule: ImmersionScoringRule, options: ImmersionLogConfigurationOptions) {
  const language = options.languages.find(language => language.code === rule.language_code)?.name ?? rule.language_code
  const unit = rule.unit_key ? unitName(rule.unit_key, options) : undefined
  return [unit, language, rule.tag?.replaceAll('_', ' ')].filter(Boolean).join(' · ') || 'All languages'
}

const confirmations = {
  publish: { label: 'Publish', pending: 'Publishing…', body: 'Published rules can’t be changed.' },
  activate: {
    label: 'Activate',
    pending: 'Activating…',
    body: 'This version will score new contest submissions.',
  },
}

/** Publishes or activates a version after confirmation. */
function ConfirmChange({ change, version }: { change: RuleSetChange; version: number }) {
  const hydrated = useHydrated()
  const changeScoring = useChangeScoring()
  const success = useContestActionSuccess()
  const copy = confirmations[change.action]
  const label = `${copy.label} version ${version}`

  return (
    <Modal
      trigger={<Button variant={change.action === 'publish' ? 'outline' : 'default'} disabled={!hydrated} aria-label={label}>{copy.label}</Button>}
      title={`${label}?`}
      footer={{
        kind: 'confirm',
        label: copy.label,
        pendingLabel: copy.pending,
        onConfirm: async () => {
          const result = await changeScoring({ update: change })
          if (!result.ok) return scoringFailures(result.reason, 'Nothing changed.')
          if (change.action === 'activate') success('Scoring version activated.', `version-${change.ruleSetId}`)
          return null
        },
      }}
    >
      <p>{copy.body}</p>
    </Modal>
  )
}
