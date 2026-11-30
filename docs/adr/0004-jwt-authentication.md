# ADR-0004: JWT authentication with bcrypt password hashing

- Status: Accepted
- Date: 2026-11-18

## Context
The API needs stateless authentication.

## Decision
Passwords are hashed with bcryptjs (cost factor 10). Login returns a signed JWT with payload { sub: userId, email }. The signing secret comes from JWT_SECRET.

## Consequences
- Stateless, simple to scale horizontally.
- Tokens expire after 1 day (`expiresIn: '1d'` in `src/user/user.module.ts`). They cannot be revoked before that unless a denylist is added.
- `JWT_SECRET` is required: the app does not start without it, and there is no fallback value. It must be long and random; never commit it.
- Passwords must be 8 to 72 characters on registration and update (bcrypt only uses the first 72 bytes). Login accepts any non-empty password up to 72 characters.
- Authentication only: any logged-in user can list, update and delete any user. There are no roles or ownership checks yet.
