import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionContestView, ImmersionLogConfigurationOptions, ImmersionScoringRuleSet } from 'api-client'
import { z } from './zod'
import type { LogFailure } from './logs'
import { settleMutation } from './mutation'
import type { Result } from './result'
import { newRuleSetSchema, type NewRuleSet } from './scoring-draft'

/** What the scoring page shows an administrator: the contest, its rule-set versions and what new rules can match. */
export type ContestScoring = {
  contest: ImmersionContestView
  options: ImmersionLogConfigurationOptions
  platformRuleSets: ImmersionScoringRuleSet[]
  contestRuleSets: ImmersionScoringRuleSet[]
}

/** Publishing makes a draft immutable; activating applies a published version to new contest submissions. */
export type RuleSetChange = { viewerId: string; contestId: string; ruleSetId: string; action: 'publish' | 'activate' }

// Named for the account it takes, so a tab from a build before accountId gets the outdated-build reload, not a validation error.
const getAccountContestScoring = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), accountId: z.guid() }))
  .handler(async ({ data }) => {
    const { readContestScoring } = await import('./scoring.server')
    return readContestScoring(data)
  })

const createRuleSet = createServerFn({ method: 'POST' })
  .inputValidator(newRuleSetSchema)
  .handler(async ({ data }) => {
    const { saveRuleSet } = await import('./scoring.server')
    return saveRuleSet(data)
  })

const changeRuleSet = createServerFn({ method: 'POST' })
  .inputValidator(z.object({
    viewerId: z.guid(),
    contestId: z.guid(),
    ruleSetId: z.guid(),
    action: z.enum(['publish', 'activate']),
  }))
  .handler(async ({ data }) => {
    const { updateRuleSet } = await import('./scoring.server')
    return updateRuleSet(data)
  })

/** A contest's scoring as one administrator reads it. */
export const contestScoringQuery = (contestId: string, accountId: string) => queryOptions({
  queryKey: ['contest-scoring', contestId, accountId],
  queryFn: (): Promise<Result<ContestScoring, LogFailure>> => getAccountContestScoring({ data: { contestId, accountId } }),
  retry: false,
  staleTime: 30_000,
})

/**
 * Creates a draft, or publishes or activates a version, for the administrator who opened the page, then reads the
 * contest's versions again. A refusal because the session ended or another account signed in refreshes the viewer. A
 * failed request is `unavailable`, because the change may or may not have been made.
 */
export function useChangeScoring() {
  const queryClient = useQueryClient()

  return async (change: { create: NewRuleSet } | { update: RuleSetChange }): Promise<Result<null, LogFailure>> => {
    const { viewerId, contestId } = 'create' in change ? change.create : change.update
    const result = await settleMutation(
      queryClient,
      'create' in change ? createRuleSet({ data: change.create }) : changeRuleSet({ data: change.update }),
    )
    // A refused or failed change may still have changed the versions, so any answer but a switched account rereads them.
    if (result.ok || result.reason !== 'switched') {
      await queryClient.invalidateQueries({ queryKey: contestScoringQuery(contestId, viewerId).queryKey })
    }
    return result
  }
}
