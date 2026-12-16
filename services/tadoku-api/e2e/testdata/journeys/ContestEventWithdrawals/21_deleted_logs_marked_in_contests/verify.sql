select contest_logs.log_id::text as log_id,
  contest_logs.contest_id::text as contest_id,
  contest_logs.log_deleted_at
from contest_logs
where contest_logs.log_id in ('d0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000002')
order by contest_logs.log_id, contest_logs.contest_id;
