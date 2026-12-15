select logs.id::text as log_id,
  coalesce(array_to_string(logs.tags, ','), 'null') as tags,
  coalesce((select string_agg(tag, ',' order by tag collate "C") from log_tags where log_tags.log_id = logs.id), '') as log_tags
from logs
where logs.id = '52fdfc07-2182-454f-963f-5f0f9a621d72'
order by logs.id;
