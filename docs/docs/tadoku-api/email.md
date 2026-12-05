---
title: Retained email
description: Transactional template rendering, SMTP delivery and holds, administrator reads and audit records, and tenant-scoped email retention.
---

# Retained email

Read this when a business operation sends email, when inspecting retained email,
or when configuring delivery. The writer, templates, delivery, reads and
retention live in `services/tadoku-api/features/email/`.

## Write inside the business transaction

Pass a `domain/mail.Message` to `email.Service.Write` inside the caller's existing
PostgreSQL transaction, and persist every returned `WriteResult.Jobs` through
`jobqueue.Service.Enqueue` before committing that same transaction. Never
enqueue after commit. The job payload contract is in
[Jobs and worker](./jobs.md#email-message-contract).

Set `RecipientUserID` to the user the message is written to when it has one.
The writer stores it as `emails.recipient_user_id`, never in the template
parameters, and email-read audits name it as their subject.

## Delivery and failures

Delivery is at least once. A crash after SMTP acceptance, an SMTP error after
the provider accepted, a failed `sent` update or a lapsed lease can send twice,
and the submitted Message-ID does not deduplicate. Replaying a failed send job
can therefore deliver a message again, so replaying is the operator's call. See
[Execution guarantees](./jobs.md#execution-and-failure-guarantees).

[SES replaces the Message-ID and Date headers](https://docs.aws.amazon.com/ses/latest/dg/header-fields.html);
investigate a delivered message with the recorded provider message ID.

## Read retained messages

`GET /emails` and `GET /emails/{id}` return rendered content and params, so
treat the response as sensitive even in development. Each `tadoku/prod` read
records a `read_email` audit entry whose subject is the email's
`recipient_user_id`, or none when the email was written without one. Token access is in
[access-token commands](./tenant-lifecycle.md#email-access-tokens).

## Retention and operations

Retention settings are in
[Worker configuration](./worker-configuration.md#email-delivery).

Live branch verification uses an already approved session or branch-owned
account fixture and confirms the selected API backend. Creating a
shared-provider session requires explicit maintainer authorization. If an
account flow needs a temporary administrator-only test entrypoint, restrict it
to the branch, remove it afterward and keep its patch and sanitized responses
outside source control. Never add a permanent public send endpoint or change
shared provider identities to manufacture verification.
