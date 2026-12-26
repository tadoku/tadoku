---
title: Retained email
description: Transactional email writes, rendering on the first send attempt, SMTP delivery and holds, administrator reads and audit records, and tenant-scoped email retention.
---

# Retained email

Read this when a business operation sends email, when inspecting retained email,
or when configuring delivery. The writer, templates, delivery, reads and
retention live in `services/tadoku-api/features/email/`. A business operation
sends email by passing a `domain/mail.Message` to `email.Service.Write`. The job
payload contract is in [Jobs and worker](./jobs.md#email-message-contract).

Set `RecipientUserID` to the user the message is written to when it has one.
The writer stores it as `emails.recipient_user_id`, never in the template
parameters, and email-read audits name it as their subject.

`Write` validates the message, makes no network call inside the transaction
and stores no content: the first send attempt renders it. Rendered content is
stored only in `email_contents`; `emails` has no subject or body column.

## Render on the first send attempt

The first send attempt renders the email and stores its subject, plain text and
HTML in `email_contents`, before it applies the hold, so a held email still has
content. Later attempts and replays reuse the stored content and never render
again. The worker renders through `tadoku-email` at
[its required renderer URL](./worker-configuration.md#email-delivery). Content
that earlier workers stored with their plain-text fallback has no HTML and is
sent as plain text.

A renderer error, timeout or unreachable renderer is retried like an SMTP error
and recorded only on the final attempt, which leaves the email `failed` with no
content. After repairing the renderer, replay the failed send job: the replay
renders the email, then sends it, or holds it in a tenant that holds its mail.

## Delivery and failures

The worker makes up to five attempts. After the first two failures it
retries within one second and then two seconds. After the third and fourth
failures it waits 30 to 60 seconds and then 2½ to 5 minutes. The waits total
about 3 to 6 minutes, plus time spent rendering, sending and waiting for a
worker. Permanent SMTP refusals follow the same schedule.

Delivery is at least once. A crash after SMTP acceptance, an SMTP error after
the provider accepted, a failed `sent` update or a lapsed lease can send twice,
and the submitted Message-ID does not deduplicate. Replaying a failed send job
can therefore deliver a message again, so replaying is the operator's call. See
[Execution guarantees](./jobs.md#execution-and-failure-guarantees).

[SES replaces the Message-ID and Date headers](https://docs.aws.amazon.com/ses/latest/dg/header-fields.html);
investigate a delivered message with the recorded provider message ID.

## Read retained messages

`GET /emails` and `GET /emails/{id}` return rendered content and params, so
treat the response as sensitive even in development. `subject`, `body` (the
plain text) and `html` are absent until the email is rendered, and `html` is
also absent for content stored by the earlier plain-text fallback.
Each `tadoku/prod` read records a `read_email` audit entry whose subject is
the email's `recipient_user_id`, or none when the email was written without
one. Token access is in
[access-token commands](./tenant-lifecycle.md#email-access-tokens).

## Retention and operations

`email.Service.Retain` in `services/tadoku-api/features/email/email_service.go`
deletes emails older than 14 days, or 3 days in `tadoku/prod`. The periods are
constants, not settings.

Live branch verification confirms the selected API backend. Creating a
shared-provider session requires explicit maintainer authorization. Never
change shared provider identities to manufacture verification.
