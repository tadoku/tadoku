select e.template, e.recipient, e.recipient_user_id, c.subject, c.text, c.html, e.params, e.status, e.created_at
from emails as e
left join email_contents as c on c.tenant = e.tenant and c.email_id = e.id
order by e.created_at
