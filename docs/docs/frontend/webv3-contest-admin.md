---
title: Webv3 contest creation and scoring
description: Webv3's contest creation form and administrator scoring page, their viewer gates, validation, writes, failure states and browser journeys.
sidebar_position: 3
---

# Webv3 contest creation and scoring

Read this when you change Webv3's contest creation form or contest scoring page.

## Contest creation

An ambiguous failure asks the user to check the contests they organize before
trying again, because the API has no idempotency key.

## Contest scoring

The API also lets a contest's organizer change its scoring; the page offers it
to administrators only. The server functions refuse scoring writes unless the
session still belongs to the administrator who opened the page.
