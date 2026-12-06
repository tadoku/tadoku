import { useActiveAnnouncements } from '@app/content/api'
import { Flash } from 'ui/components/Flash'
import { ArrowTopRightOnSquareIcon, XMarkIcon } from '@heroicons/react/20/solid'
import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { toast } from 'react-toastify'

const STORAGE_KEY = 'dismissed_announcements'

// Blocked or unreadable storage reads as nothing dismissed; the next dismissal tells the visitor if it can't be kept.
function getDismissedIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function getPathname(href: string): string {
  try {
    return new URL(href, window.location.origin).pathname
  } catch {
    return href
  }
}

export default function AnnouncementBanner() {
  const { data: announcements } = useActiveAnnouncements()
  const { asPath } = useRouter()
  const [dismissedIds, setDismissedIds] = useState<string[]>([])

  useEffect(() => {
    if (!announcements) return
    const activeIds = new Set(announcements.map(a => a.id))
    setDismissedIds(getDismissedIds().filter(id => activeIds.has(id)))
  }, [announcements])

  // The state holds only running announcements, so storing it forgets dismissals of ones that have ended.
  const handleDismiss = (id: string) => {
    const next = [...dismissedIds, id]
    setDismissedIds(next)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      toast.warning("We couldn't remember that you closed this announcement, so you may see it again later. Your browser might be blocking this site from saving data.")
    }
  }

  if (!announcements || announcements.length === 0) {
    return null
  }

  const visible = announcements.filter(a => !dismissedIds.includes(a.id))

  if (visible.length === 0) {
    return null
  }

  return (
    <div className="relative z-10 mb-4 space-y-2">
      {visible.map(announcement => (
        <div key={announcement.id} className="relative">
          <Flash
            style={announcement.style}
            href={announcement.href && getPathname(announcement.href) !== asPath ? announcement.href : undefined}
            className="pr-10"
          >
            <div className="auto-format text-sm [&_p]:m-0 [&_p+p]:mt-1">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
                {announcement.content}
              </ReactMarkdown>
              {announcement.href && getPathname(announcement.href) !== asPath ? <span className="inline-flex items-center gap-1 mt-1 underline">Learn more <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" /></span> : null}
            </div>
          </Flash>
          {/* oxlint-disable-next-line legacy/btn-classes -- An icon-only dismiss control in the banner's corner. */}
          <button
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              handleDismiss(announcement.id)
            }}
            className="absolute right-3 top-2 p-1 hover:backdrop-brightness-90 hover:backdrop-saturate-150 transition-colors"
            title="Dismiss"
            aria-label="Dismiss announcement"
          >
            <XMarkIcon className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
