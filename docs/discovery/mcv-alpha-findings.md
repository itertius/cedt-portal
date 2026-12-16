# MyCourseVille Alpha discovery (2026-12-16)

Source: the public web bundle of `https://alpha.mycourseville.com` (version `VITE_MCV_VERSION` 0.16.9), the entry script plus 110 lazy chunks. No login and no personal data were used.

## Auth

- Login URL: `https://www.mycourseville.com/api/oauth/authorize?response_type=code&client_id=raZMrnZyw8hQAoFwjkzMV6hvoqd8bvcDD5HdfeJx&redirect_uri=https://alpha.mycourseville.com/`. The app sends no `state`.
- Code exchange: `POST https://api-v2.alpha.mycourseville.com/v2/auth/login` with body `{"code": "..."}`. A success returns HTTP 200 and `{data: {access_token, refresh_token}}`.
- Refresh: `POST https://api-v2.alpha.mycourseville.com/v2/auth/refresh` with body `{"refresh_token": "..."}`. It returns the same shape. The app keeps the refresh token in localStorage.
- Logout: `POST https://api-v2.alpha.mycourseville.com/v2/auth/logout` with `Authorization: Bearer`.
- The bundle still defines `VITE_AUTH_BASE_URL=https://api.alpha.mycourseville.com/auth`, the v1 auth path described in `MyCourseVille-GraphQL.md`, but the login code calls the v2 base above.

## Data

- A GraphQL client still posts to `https://api.alpha.mycourseville.com/query` through Relay. The shipped bundle contains no query text, and no `myCoursesBySemester` or `AssignmentFilter`, so the query in `MyCourseVille-GraphQL.md` is not used by the current web app.
- The current web app reads REST from `https://api-v2.alpha.mycourseville.com`:
  - `GET /v2/student/assignments?filter=<value>` returns a flat list of `{courseId, assignmentId, type, title, isSubmitted, submittedAt, hasFeedback, outDate, dueDate}`.
  - `GET /v2/student/upcoming-assignments`, `/v2/student/courses`, `/v2/student/me`, `/v2/student/announcements` and `/v2/student/registrations` also exist.
  - The courses list item has `courseId`, `courseNo`, `semester`, `isOnlineCourse` and `legacyCourseUrl`.
- The allowed `filter` values are not in the bundle, because the value comes from UI state.
- Whether `courseId` equals the legacy `cv_cid` is not confirmed. That needs one authenticated response.
