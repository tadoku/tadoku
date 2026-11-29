import { Table } from 'paper-ui'
import { Link } from 'react-router-dom'

export function GuideRules() {
  return (
    <>
      <p className="mb-7 mt-0 max-w-measure-detail text-base leading-180">The competition is friendly. The record should be honest. Every contest has its own dates, permitted activities and scoring rules; check that context before submitting.</p>
      <section className="mt-10 scroll-mt-6 max-tablet:mt-8 [.guide-header+&]:mt-0 [&>h2]:mb-3 [&>h2]:mt-0 [&>h2]:font-display [&>h2]:text-xl [&>h2]:leading-150 [&_p]:mb-4 [&_p]:mt-0 [&_p]:max-w-measure-prose [&_p]:leading-180 [&>p:last-child]:mb-0 [&_.guide-fineprint]:mt-3 [&_.guide-fineprint]:text-fine [&_.guide-fineprint]:leading-170 [&_.guide-fineprint]:text-muted" id="dates">
        <h2>Contest times are local to you</h2>
        <p>Contest start times and deadlines are shown in your device’s time zone. Activity dates stay on the day you recorded. The registration deadline and contest end date are different. A round may still be running after it stops accepting new participants. Activity must fall within the contest’s eligible period.</p>
        <Link className="text-link" to="/contests/round5">See a contest’s dates and rules</Link>
      </section>
      <section className="mt-10 scroll-mt-6 max-tablet:mt-8 [.guide-header+&]:mt-0 [&>h2]:mb-3 [&>h2]:mt-0 [&>h2]:font-display [&>h2]:text-xl [&>h2]:leading-150 [&_p]:mb-4 [&_p]:mt-0 [&_p]:max-w-measure-prose [&_p]:leading-180 [&>p:last-child]:mb-0 [&_.guide-fineprint]:mt-3 [&_.guide-fineprint]:text-fine [&_.guide-fineprint]:leading-170 [&_.guide-fineprint]:text-muted" id="fair-participation">
        <h2>Fair participation</h2>
        <ul className="m-0 grid gap-3 ps-5.5 leading-180">
          <li>Submit reading or listening you actually completed, as accurately as reasonably possible.</li>
          <li>Log regularly. Recording a little each day makes your progress easier to follow.</li>
          <li>Check repeat eligibility before submitting material you have read or listened to before.</li>
          <li>Use an appropriate display name and respect the other people taking part.</li>
        </ul>
      </section>
      <section className="mt-10 scroll-mt-6 max-tablet:mt-8 [.guide-header+&]:mt-0 [&>h2]:mb-3 [&>h2]:mt-0 [&>h2]:font-display [&>h2]:text-xl [&>h2]:leading-150 [&_p]:mb-4 [&_p]:mt-0 [&_p]:max-w-measure-prose [&_p]:leading-180 [&>p:last-child]:mb-0 [&_.guide-fineprint]:mt-3 [&_.guide-fineprint]:text-fine [&_.guide-fineprint]:leading-170 [&_.guide-fineprint]:text-muted" id="scores">
        <h2>Understand the score you see</h2>
        <p>Record reading in pages, sentences or characters, and listening in minutes. A log’s personal score and its contest scores are separate records. Never add them together to describe that log.</p>
        <Table
          caption="Personal score units in this playground"
          minWidth="0"
          columns={[
            { id: 'unit', header: 'Unit', rowHeader: true, cell: row => row.unit },
            { id: 'rate', header: 'Sample conversion', cell: row => row.rate },
          ]}
          rows={[
            { unit: 'Pages', rate: '1 point per page' },
            { unit: 'Sentences', rate: '1 point per 20 sentences' },
            { unit: 'Characters · Japanese, Korean, Chinese, Mandarin', rate: '1 point per 400 characters' },
            { unit: 'Characters · other languages', rate: 'About 1 point per 1,200 characters' },
            { unit: 'Listening minutes', rate: '0.5 points per minute' },
          ]}
        />
        <p>For pages, choose at most one modifier: Manga or Comic multiplies the score by 0.2; Two column by 1.6. Passive listening multiplies the listening score by 0.5. The reading and listening circle contests use their own fixed minute rates without these personal modifiers.</p>
        <Table
          caption="One record, two scoring contexts"
          captionVisibility="screen-reader"
          minWidth="0"
          columns={[
            { id: 'context', header: 'Context and example rule', rowHeader: true, cell: row => <span className="block leading-150 [&_small]:mt-1 [&_small]:block [&_small]:text-fine [&_small]:font-regular [&_small]:text-muted">{row.context}<small>{row.rule}</small></span> },
            { id: 'score', header: 'Score', align: 'end', cell: row => row.score },
          ]}
          rows={[
            { context: 'Personal record', rule: '20 pages × 1 point', score: '20' },
            { context: 'A community contest', rule: '20 pages × 0.5 points', score: '10' },
          ]}
        />
        <p className="guide-fineprint">These rates are illustrative. The rule saved with your log or contest submission determines its score.</p>
        <Link className="text-link" to="/logs/reading-konbini">See the breakdown in log details</Link>
      </section>
      <section className="mt-10 scroll-mt-6 max-tablet:mt-8 [.guide-header+&]:mt-0 [&>h2]:mb-3 [&>h2]:mt-0 [&>h2]:font-display [&>h2]:text-xl [&>h2]:leading-150 [&_p]:mb-4 [&_p]:mt-0 [&_p]:max-w-measure-prose [&_p]:leading-180 [&>p:last-child]:mb-0 [&_.guide-fineprint]:mt-3 [&_.guide-fineprint]:text-fine [&_.guide-fineprint]:leading-170 [&_.guide-fineprint]:text-muted" id="eligibility">
        <h2>Eligibility and repeats</h2>
        <p>Official rounds include reading and listening. A community contest may accept a smaller set of activities or languages. Books, manga, games, podcasts and video describe the material; choose the activity you actually did.</p>
        <p>For repeats or changes to playback speed, consult the applicable contest guidance before submitting. Check the score preview; do not apply a second manual adjustment when a scoring rule already accounts for it.</p>
      </section>
      <section className="mt-10 scroll-mt-6 max-tablet:mt-8 [.guide-header+&]:mt-0 [&>h2]:mb-3 [&>h2]:mt-0 [&>h2]:font-display [&>h2]:text-xl [&>h2]:leading-150 [&_p]:mb-4 [&_p]:mt-0 [&_p]:max-w-measure-prose [&_p]:leading-180 [&>p:last-child]:mb-0 [&_.guide-fineprint]:mt-3 [&_.guide-fineprint]:text-fine [&_.guide-fineprint]:leading-170 [&_.guide-fineprint]:text-muted" id="questions">
        <h2>When something looks wrong</h2>
        <p>If a submission seems incorrect, contact the team with the log and contest links. Include the amount recorded and the score you expected so the context is clear.</p>
        <Link className="text-link" to="/contact">Ask about a rule</Link>
      </section>
    </>
  )
}
