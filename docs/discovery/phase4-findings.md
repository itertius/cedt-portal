# Phase 4 discovery findings (2026-12-10)

These findings come from a read-only look at the owner's logged-in Chrome. Field names and page structure only: no personal values were copied. The fixtures built from this must use synthetic values, with student ID `6900000000`.

## Skipped

- **ICES** (`cedt-ices.com`): it is the internship and co-op system ("ระบบฝึกงานและสหกิจศึกษา"), not course evaluations. Skipped by the owner. It keeps only its launcher link.
- **Grader deadlines**: none exist. `/main/list` is a server-rendered Rails DataTable of about 385 always-open problems, with columns No., Name, Best Score, Latest Results. It has no contest, due or close dates. The existing JWT sync already covers problems and scores.

## Nisitez (`nisitez.siamcodex.com`)

- Next.js App Router, server-rendered (RSC). The pages call no JSON `/api/*`. Login is a cookie session via `/api/auth/cedt` or `/api/auth/google`. Logged-out requests redirect to `/login`.
- **Inbox** at `/portal/inbox`, "แบบฟอร์มและคำขอที่เจ้าหน้าที่ส่งถึงคุณ" (forms and requests sent to you by staff). Each item is:

  ```html
  <a href="/portal/inbox/<uuid>">
    <div><p class="truncate font-medium">TITLE</p>
         <p class="text-xs text-muted-foreground">TYPE · ส่งเมื่อ D MMM YYYY(พ.ศ.)</p> …</div>
    <span data-slot="badge" data-variant="success">ตอบแล้ว</span>
  </a>
  ```

  - `ตอบแล้ว` means answered, `data-variant="success"`. The unanswered badge was not seen because the owner had none. Treat any badge other than `ตอบแล้ว` as pending.
  - Dates are Thai Buddhist-era short months, e.g. `4 พ.ย. 2569`. No due date appears on the list or on the detail page.
  - **The inbox can contain a `regcode`**, a registration code shown next to the title. **The collector must strip it** and send only uuid, title, type, sentAt and answered.
- **Links** at `/portal/links`, "ระบบของสาขา" (your program's systems). Items are `<a href="https://…" target="_blank">` with a title span, "(เปิดในแท็บใหม่)" and a description. Seen: Reg Chula (`https://www.reg.chula.ac.th/`), MyCourseVille (`https://www.mycourseville.com/`). Import title, URL (http/https only) and description.
- **Portal home** at `/portal` shows grades, GPAX, competitions and registration history. **Out of scope**: sensitive and not actionable. The collector must not read it.
- Plan: unanswered inbox forms become tasks (`source: nisitez`, `sourceId: uuid`, no `dueAt`, `url` set to the detail page). An answered form drops out of the snapshot.

## Talent Journey (`talent.cedt.community`)

- Next.js with NextAuth. `GET /api/auth/session` returns `{accessToken, accessTokenExpires, expires, user:{id, role, name, studentId, profilePictureUrl, isFromIdp}}`. The personal API takes `Authorization: Bearer <accessToken>`.
- **Score requests** (คำขอเทียบคะแนน, page `/score-requests`):
  - Endpoints: `GET /api/v2/semesters`, then `GET /api/v2/score-requests?semester=<id>&pageNum=1&pageLimit=<n>`.
  - Response: `{success, message, total, pagination, data:[{id, semester:{id,year,sequence}, scoreRequestCategory:{id,topic}, scoreRequestSubCategory:{id,topic,score,unit}, topic, organization, description, startDate, endDate, location, evidenceFiles[], step:number, score, includeRequester, createdAt, updatedAt}]}`.
  - The UI has 4 statuses: กำลังร่าง (draft), กำลังพิจารณา (under review), สำเร็จแล้ว (done), ยกเลิกแล้ว (cancelled). **Step mapping, confirmed from the page bundle:** `0` = cancelled (ยกเลิกแล้ว), `1` = draft (ร่างคำขอ / กำลังร่าง), `2` and `3` = under review (กำลังพิจารณา), `4` = done (สำเร็จแล้ว).
- **Activity log** (profile "ประวัติการเข้าร่วม"):
  - Endpoint: `GET /api/v2/activity-log/user/<userId>?pageLimit=100&semester=<id>`.
  - Response: `{…, data:{user, scoreSource:{url,label}, items:[{id, kind, title, organization, semester, status:{code,label}, occurredAt, timeline[], reference:{type,id,href}}]}}`.
  - It is history only, not actionable.
- `/api/v2/home/bootstrap` (public) has no per-user registration flag, only `isAppliable`. No upcoming "my registered activities" endpoint was found.
- Plan:
  - Score requests in **draft** become tasks such as "Submit score request: TOPIC", with a link to `/score-requests`. Under review, done and cancelled items create no task.
  - The activity log is shown read-only, or skipped.
  - The collector fetches with the page's own session from the content script, and **never sends the accessToken to the hub**.
