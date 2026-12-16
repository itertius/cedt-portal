# Product

## Platform

web (Next.js, deployed on Vercel; staging `dev.hub.witsanupong-kolakul.com`, production `hub.witsanupong-kolakul.com`).

## Users

CEDT students at Chulalongkorn University who juggle MyCourseVille, the Grader, Talent Journey, the Intern Portal, Nisitez and ICES. They open the hub on a phone between classes or on a laptop at night. Access is invite-only for now (`ALLOWED_EMAILS`).

## Purpose

One place that gathers deadlines and activity from every CEDT platform, with a calendar, notes, a study community, study groups and an AI assistant. Success: a student opens one page and knows what is overdue, what is due soon and what is new.

## Tone

Calm, plain and quick to scan. English and Thai are equals. No hype, no emoji as UI.

## Constraints

- The hub only reads from other platforms with the student's own session or login, and never stores a password in plain text.
- Real student IDs, emails and passwords never go into fixtures, docs or commits (use `6900000000`).
- Design rules live in `DESIGN.md`.
