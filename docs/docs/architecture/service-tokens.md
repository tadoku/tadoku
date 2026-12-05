---
sidebar_position: 4
title: Service-to-service authentication
description: How Tadoku API exchanges its Kubernetes service account token for short-lived Oathkeeper service JWTs to call internal services such as Flipt.
---

# Service-to-Service Authentication

Read this when you add an authenticated call from Tadoku API to an internal service, change an Oathkeeper token-exchange rule, or debug a failed token exchange.

## Overview

Tadoku API never sends its Kubernetes credential to an internal service such as
Flipt. It exchanges a projected service account token at Oathkeeper for a
short-lived service JWT scoped to one target, and Oathkeeper guards the target
routes with that JWT. The projected token's audience identifies the caller, not
the target.
