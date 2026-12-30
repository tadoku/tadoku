update contest_logs
set duration_seconds = 120
where contest_id = 'f0000000-0000-4000-8000-000000000002'
  and log_id = 'd0000000-0000-4000-8000-000000000002';
