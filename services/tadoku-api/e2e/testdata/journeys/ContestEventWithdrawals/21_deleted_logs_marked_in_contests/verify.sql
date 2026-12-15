select contest_logs.log_id::text as log_id,
  contest_logs.contest_id::text as contest_id,
  logs.deleted_at is not null as log_deleted,
  contest_logs.log_deleted_at is not distinct from logs.deleted_at as deletion_copied
from contest_logs
inner join logs on logs.id = contest_logs.log_id
where logs.id in ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002')
order by contest_logs.log_id, contest_logs.contest_id;
