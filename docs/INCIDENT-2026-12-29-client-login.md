# Incident 2026-12-29: first-time client sign-in

## Summary

A first-time user could land on the regular sign-in screen instead of continuing registration after opening an invitation, refreshing the page, or completing email verification. A password reset was not applicable before an account had been created.

## Resolution

- The client flow now preserves invitation context across the registration and verification transition.
- The sign-in flow explains that first-time users must start with their personal invitation.
- The change was deployed before this documentation update. This document makes no code or production changes.

## Verification and limits

The implementation report records automated tests and a production walkthrough using synthetic accounts only, covering registration, verification, login, password reset, duplicate prevention, and cleanup. Actual customer entry, email branding, and submission of the first revision round were not verified by those tests.

## Operational lesson

Use the existing authorized onboarding workflow, keep invitation links and operational identifiers private, and distinguish synthetic verification from real customer acceptance. Record approved production operations through their normal audit path. Detailed incident evidence is maintained privately.
