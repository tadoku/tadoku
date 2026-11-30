import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, PageHeader, Pagination, StatusTag, Table, buttonClassName, type StatusTagTone } from 'paper-ui'
import { PlusIcon, iconClassName } from 'paper-ui/icons'
import {
  announcementHref,
  announcementListQuery,
  announcementPageSize,
  announcementWindow,
  type AdminAnnouncement,
  type AnnouncementWindow,
} from '../lib/admin-announcements'
import { formatInstant } from '../lib/admin-content'
import { stringifySearch } from '../lib/search'
import { NamespaceForm } from './AdminContentList'
import { AppLink, renderLink } from './router-link'

const windowTags: Record<AnnouncementWindow, { label: string; tone: StatusTagTone }> = {
  active: { label: 'Active', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'information' },
  ended: { label: 'Ended', tone: 'neutral' },
}

export function AnnouncementWindowTag({ announcement, now }: { announcement: Pick<AdminAnnouncement, 'startsAt' | 'endsAt'>; now: number }) {
  const tag = windowTags[announcementWindow(announcement, now)]
  return <StatusTag tone={tag.tone}>{tag.label}</StatusTag>
}

/** A namespace's announcements with when each shows, ended ones included. */
export function AdminAnnouncements({ namespace, page, now }: { namespace: string; page: number; now: number }) {
  const list = useQuery(announcementListQuery(namespace, page))
  const pages = list.data?.ok ? Math.ceil(list.data.data.total / announcementPageSize) : 0

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Announcements"
        className="mb-0"
        actions={(
          <AppLink className={buttonClassName()} href={announcementHref.create(namespace)}>
            <PlusIcon className={iconClassName()} />New announcement
          </AppLink>
        )}
      />
      <NamespaceForm namespace={namespace} listHref={announcementHref.list} />
      {list.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          title="Announcements couldn’t be loaded"
          description="Try loading them again."
          actions={<Button loading={list.isFetching} onClick={() => void list.refetch()}>Try again</Button>}
        />
      ) : list.data ? (
        <>
          <Table
            caption="Announcements"
            captionVisibility="screen-reader"
            rows={list.data.data.announcements}
            getRowKey={announcement => announcement.id}
            emptyMessage="No announcements in this namespace yet."
            minWidth="0"
            className="border border-rule bg-paper"
            tableClassName="border-y-0 [&_tbody_tr:last-child>*]:border-b-0"
            columns={[
              {
                id: 'title',
                header: 'Title',
                rowHeader: true,
                cellClassName: 'align-middle wrap-anywhere',
                cell: announcement => (
                  <AppLink className="text-link hover:text-link-hover" href={announcementHref.edit(namespace, announcement.id)}>{announcement.title}</AppLink>
                ),
              },
              {
                id: 'status',
                header: 'Status',
                cellClassName: 'align-middle',
                cell: announcement => <AnnouncementWindowTag announcement={announcement} now={now} />,
              },
              { id: 'starts', header: 'Starts', headerClassName: 'max-sm:hidden', cellClassName: 'align-middle max-sm:hidden', cell: announcement => formatInstant(announcement.startsAt) },
              { id: 'ends', header: 'Ends', cellClassName: 'align-middle', cell: announcement => formatInstant(announcement.endsAt) },
            ]}
          />
          {pages > 1 ? (
            <Pagination
              label="Announcement pages"
              totalPages={pages}
              currentPage={Math.min(page, pages)}
              getHref={target => `${announcementHref.list(namespace)}${stringifySearch({ page: target })}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )
}
