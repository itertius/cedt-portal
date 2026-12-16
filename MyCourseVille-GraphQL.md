# MyCourseVille GraphQL API

> **หมายเหตุ (16 ธันวาคม 2026):** เว็บ Alpha รุ่น 0.16.9 ไม่ได้ใช้ query นี้ แต่ใช้ REST ที่ `api-v2.alpha.mycourseville.com` ดูรายละเอียดใน `docs/discovery/mcv-alpha-findings.md` ส่วนตัวเชื่อมต่อในโปรเจกต์ใช้ REST ดังกล่าว

คู่มือภาษาไทยสำหรับอ่านรายวิชาและงานที่ได้รับมอบหมายในหนึ่งภาคการศึกษา ผ่าน MyCourseVille Alpha ในฐานะนักศึกษา

> เอกสารอ้างอิงแบบไม่เป็นทางการ ครอบคลุมเฉพาะคำขอที่ตรวจสอบจากโค้ด ณ 16 ธันวาคม 2026 ยังไม่ได้ทดสอบกับเซิร์ฟเวอร์จริงหรือยืนยัน schema ทั้งระบบ

## 1. การเชื่อมต่อ

| รายการ        | ค่า                                                           |
| ------------- | ------------------------------------------------------------ |
| HTTP method   | `POST`                                                       |
| Endpoint      | `https://api.alpha.mycourseville.com/query`                  |
| Content-Type  | `application/json`                                           |
| Authorization | `Bearer <access_token>`                                      |
| Request body  | JSON ที่มี `query` เป็นข้อความ GraphQL และ `variables` เป็น object |

`me` หมายถึงเจ้าของ access token จึงไม่ต้องระบุรหัสนักศึกษาในคำขอ ใช้เฉพาะ token ที่ได้รับอนุญาตและเก็บไว้นอกไฟล์โค้ด

### การยืนยันตัวตนของ Alpha

1. เมื่อเข้าสู่ระบบแล้ว เว็บ Alpha ขอ authorization code ผ่าน `GET https://www.mycourseville.com/api/oauth/authorize` โดยส่ง `response_type=code`, `client_id`, `redirect_uri` และ `state`
2. หลังอนุมัติ ระบบส่งเบราว์เซอร์กลับไปยัง redirect URI พร้อม `code`
3. Alpha ส่ง `POST https://api.alpha.mycourseville.com/auth/login` พร้อม JSON `{"code":"<authorization_code>"}` แล้วอ่าน `access_token` จากผลลัพธ์
4. ใช้ access token ใน header ของคำขอ GraphQL

ขั้นตอนนี้อธิบายพฤติกรรมของเว็บ Alpha การลงทะเบียนแอปภายนอก อายุ token และวิธีต่ออายุยังไม่มีข้อมูลยืนยัน

## 2. อ่านรายวิชาและงาน

บันทึกคำสั่งต่อไปนี้เป็น `courses.graphql` เพื่อใช้กับตัวอย่าง Python ด้านล่าง

```graphql
query CoursesWithAssignments($semester: String!, $year: String!, $filter: AssignmentFilter!) {
  me {
    myCoursesBySemester(semester: $semester, year: $year) {
      student {
        courseID
        title
        courseNumber
        courseYear
        semester
        assignments(filter: $filter) {
          courseID
          id
          title
          type
          status
          outDate
          dueDate
        }
      }
    }
  }
}
```

ชื่อ operation ตั้งขึ้นเพื่อให้อ่านง่าย เครื่องหมาย `!` ระบุว่าต้องส่งค่าและห้ามเป็น `null`

| ตัวแปร      | ชนิด                 | ตัวอย่าง   | ความหมาย                                 |
| ---------- | ------------------- | -------- | ---------------------------------------- |
| `semester` | `String!`           | `"2"`    | ภาคเรียน ค่าที่พบคือ `"1"`, `"2"`, `"3"`      |
| `year`     | `String!`           | `"2025"` | ปีการศึกษา ค.ศ. ที่เริ่มต้นปีการศึกษานั้น           |
| `filter`   | `AssignmentFilter!` | `"ALL"`  | ขอรายการงานทั้งหมดที่บัญชีมีสิทธิ์เห็น ยังไม่ยืนยันค่าอื่น |

ตัวอย่างสำหรับภาคเรียนที่ 2 ปีการศึกษา 2568 แม้วันส่งงานจะอยู่ในปี 2026 ให้ส่งปีการศึกษาเป็น `"2025"`

```json
{ "semester": "2", "year": "2025", "filter": "ALL" }
```

## 3. ตัวอย่างผลลัพธ์

ข้อมูลทั้งหมดเป็นข้อมูลสมมติ ใช้แสดงตำแหน่งฟิลด์เท่านั้น ชนิดข้อมูลขาออก ค่าของ `type` และ `status` รวมถึงรูปแบบเวลาจริงอาจแตกต่างกัน

```json
{
  "data": {
    "me": {
      "myCoursesBySemester": {
        "student": [
          {
            "courseID": "C101",
            "title": "Introduction to Computing",
            "courseNumber": "0000001",
            "courseYear": "2025",
            "semester": "2",
            "assignments": [
              {
                "courseID": "C101",
                "id": "A01",
                "title": "Problem Set 1",
                "type": "HOMEWORK",
                "status": "ASSIGNED",
                "outDate": "2026-01-12T09:00:00+07:00",
                "dueDate": "2026-01-19T23:59:00+07:00"
              }
            ]
          }
        ]
      }
    }
  }
}
```

### วิธีอ่านฟิลด์

เริ่มที่ `data.me.myCoursesBySemester.student` ซึ่งเป็นรายการรายวิชา แต่ละวิชามีรายการ `assignments` ของตัวเอง

| ระดับ | ฟิลด์                      | ความหมาย                                                    |
| ---- | ------------------------ | ----------------------------------------------------------- |
| วิชา  | `courseID`               | ตัวระบุวิชาในระบบ                                              |
| วิชา  | `courseNumber`           | รหัสวิชาในหลักสูตร ควรเก็บเลขศูนย์นำหน้าไว้                          |
| วิชา  | `title`                  | ชื่อวิชา                                                       |
| วิชา  | `courseYear`, `semester` | ปีการศึกษาและภาคเรียนของวิชา                                    |
| วิชา  | `assignments`            | รายการงานตามตัวกรอง                                          |
| งาน  | `courseID`, `id`         | ตัวระบุวิชาและตัวระบุงานตามลำดับ                                  |
| งาน  | `title`                  | ชื่องาน                                                       |
| งาน  | `type`, `status`         | ประเภทและสถานะงาน ควรเก็บค่าต้นฉบับหากพบค่าที่ไม่รู้จัก                |
| งาน  | `outDate`, `dueDate`     | เวลาที่ออกงานและกำหนดส่ง ควรตรวจค่า null และเขตเวลาก่อนเปรียบเทียบ |

## 4. ตัวอย่าง Python

ติดตั้ง `requests` และกำหนดตัวแปรสภาพแวดล้อม `MCV_ACCESS_TOKEN` เป็น token โดยไม่ใส่คำว่า Bearer จากนั้นรันในโฟลเดอร์เดียวกับ `courses.graphql`

```python
import os
from pathlib import Path

import requests

response = requests.post(
    "https://api.alpha.mycourseville.com/query",
    headers={"Authorization": "Bearer " + os.environ["MCV_ACCESS_TOKEN"]},
    json={
        "query": Path("courses.graphql").read_text(encoding="utf-8"),
        "variables": {"semester": "2", "year": "2025", "filter": "ALL"},
    },
    timeout=30,
)
response.raise_for_status()
body = response.json()
if body.get("errors"):
    raise ValueError("GraphQL returned errors. Results may be incomplete.")

courses = body["data"]["me"]["myCoursesBySemester"]["student"]
if not isinstance(courses, list):
    raise ValueError("Expected a course list")
for course in courses:
    tasks = course.get("assignments")
    if not isinstance(tasks, list):
        raise ValueError("Expected an assignment list")
    for task in tasks:
        print(course["courseNumber"], task["title"], task.get("dueDate") or "—")
```

## 5. การตรวจผลลัพธ์

| สิ่งที่พบ                           | วิธีจัดการ                                                             |
| ------------------------------- | ------------------------------------------------------------------- |
| HTTP 401 หรือ 403                | ตรวจสอบ token และสิทธิ์ของบัญชี                                          |
| HTTP 200 แต่มี `errors`           | อ่าน `errors[].message` และ `path` ถ้ามี ข้อมูลใน `data` อาจมาเพียงบางส่วน |
| `student: []` และไม่มี errors     | ไม่มีรายวิชาที่ส่งกลับมาในเทอมนั้น ตรวจสอบปี ค.ศ. และภาคเรียน                  |
| `assignments: []` และไม่มี errors | วิชานั้นไม่มีงานที่ส่งกลับมาตามตัวกรอง                                        |
| รายการหายไปหรือเป็น `null`        | ตรวจสอบโครงสร้างผลลัพธ์ก่อนสรุปว่าไม่มีงาน                                  |

เอกสารนี้ยังไม่ครอบคลุมคะแนน ประกาศ เอกสารประกอบการเรียน หรือคำสั่งแก้ไขข้อมูล เพราะยังไม่มีคำขอ GraphQL สำหรับตรวจสอบส่วนเหล่านี้
