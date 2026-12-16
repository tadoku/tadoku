select logs.id::text as log_id,
  coalesce(array_to_string(logs.tags, ','), 'null') as tags,
  coalesce((select string_agg(tag, ',' order by tag collate "C") from log_tags where log_tags.log_id = logs.id), '') as log_tags,
  coalesce((
    select json_agg(json_build_object(
      'contest_id', contest_logs.contest_id,
      'user_id', contest_logs.user_id,
      'language_code', contest_logs.language_code,
      'log_activity_id', contest_logs.log_activity_id,
      'tags', contest_logs.tags,
      'log_deleted_at', contest_logs.log_deleted_at
    ) order by contest_logs.contest_id)
    from contest_logs
    where contest_logs.log_id = logs.id
  ), '[]') as contest_copies
from logs
where logs.id = '52fdfc07-2182-454f-963f-5f0f9a621d72'
order by logs.id;
