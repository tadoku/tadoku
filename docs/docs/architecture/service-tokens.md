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

## Adding a target

Add an `s2s:` exchange rule with the caller's audience, the exact
`expected_subject` and an `id_token` mutator setting `aud` to the target in
`k8s/dev/base/oathkeeper/rules.yaml`; add target rules that require that
audience; and wrap the client with
`s2s.NewAuthTransport`.

## Failure modes

| Failure | Result |
| --- | --- |
| Projected token invalid, expired or with the wrong audience | Oathkeeper returns `401`. |
| Valid token from the wrong service account | token-reflector and Oathkeeper return `403`. |
| token-reflector cannot fetch the Kubernetes JWKS | `/jwks` returns `502`, so Oathkeeper cannot verify caller tokens. |
| Service JWT missing or with the wrong audience on a target route | Oathkeeper returns `401`. |
