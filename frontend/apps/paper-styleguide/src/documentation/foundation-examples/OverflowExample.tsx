const days = [
  'Monday 1',
  'Tuesday 2',
  'Wednesday 3',
  'Thursday 4',
  'Friday 5',
  'Saturday 6',
  'Sunday 7',
]
const pages = [32, 48, 16, 0, 24, 60, 40]

export default function ReadingTotals() {
  return (
    <div
      role="region"
      aria-label="Reading totals, September 1 to 7"
      tabIndex={0}
      className="max-w-full overflow-x-auto"
    >
      <table className="border-collapse text-sm [&_:is(th,td)]:whitespace-nowrap [&_:is(th,td)]:border-b [&_:is(th,td)]:border-rule [&_:is(th,td)]:px-4 [&_:is(th,td)]:py-2 [&_:is(th,td)]:text-start">
        <caption className="mb-3 text-start font-bold">
          Pages read, September 1 to 7
        </caption>
        <thead>
          <tr>
            <th scope="col">Language</th>
            {days.map(day => (
              <th key={day} scope="col">
                {day} September
              </th>
            ))}
            <th scope="col">Total pages</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Japanese</th>
            {pages.map((count, index) => (
              <td key={days[index]}>{count}</td>
            ))}
            <td>{pages.reduce((sum, count) => sum + count, 0)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
