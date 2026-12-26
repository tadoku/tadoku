import { PageHeader, prose } from 'paper-ui'
import { blogHref, type BlogPost } from '../lib/content'
import { published } from './ContentPages'
import Markdown from './Markdown'
import { renderLink } from './router-link'

export function BlogPostArticle({ post }: { post: BlogPost }) {
  return (
    <article className="min-w-0 max-w-article">
      <PageHeader
        title={post.title}
        className="mb-8"
        classNames={{ lead: '[&_time]:text-metadata' }}
        lead={<time dateTime={post.publishedAt}>{published(post)}</time>}
        backLink={{ href: blogHref.list(), label: 'Blog' }}
        renderLink={renderLink}
      />
      <div className={prose({ className: 'content-prose' })}>
        <Markdown>{post.content}</Markdown>
      </div>
    </article>
  )
}
