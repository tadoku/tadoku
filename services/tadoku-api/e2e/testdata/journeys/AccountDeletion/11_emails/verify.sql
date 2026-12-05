select template, recipient, recipient_user_id, subject, body, params, status, created_at
from emails
order by created_at
