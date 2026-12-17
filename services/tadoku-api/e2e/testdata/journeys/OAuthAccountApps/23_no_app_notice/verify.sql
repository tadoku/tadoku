select task_type, payload from jobs where task_type like 'oauth.%' order by id;
