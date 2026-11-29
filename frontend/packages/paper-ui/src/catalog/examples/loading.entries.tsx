import { cluster, Loading, stack } from 'paper-ui'

export default function Example() {
  return (
    <div className={stack()}>
      <div className={cluster()}>
        <Loading label="Loading reading entries" />
        <span>Your saved entries will appear here.</span>
      </div>
      <h3>Sizes</h3>
      <div className={cluster({ className: 'items-end' })} aria-hidden="true">
        <span className={stack({ className: 'items-center' })}>
          <Loading size="small" />
          <span>Small</span>
        </span>
        <span className={stack({ className: 'items-center' })}>
          <Loading />
          <span>Default</span>
        </span>
        <span className={stack({ className: 'items-center' })}>
          <Loading size="large" />
          <span>Large</span>
        </span>
      </div>
    </div>
  )
}
