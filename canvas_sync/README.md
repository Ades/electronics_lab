# canvas_sync

Sets the Canvas assignments **Förberedelse Laboration 1–7** (course 24236, percent grading) from the
students' lab-challenge progress in Electronics Lab.

## How it works

1. A student types their user id in the app (the field under *Electronics Lab*). Each time they
   complete a checked step of a lab challenge, the app's API (`server/server.js`) adds the step to
   `electronics_lab.challenge_progress` and sets `step_done_at` to now. The set of steps only grows,
   so restarting a challenge never lowers the grade.
2. `sync.js` runs every `INTERVAL` seconds (default 900 = 15 min). For each user and started lab it computes
   *completed checked steps / checked steps* (rounded down; Lab 2 = mean of `lab2a` and `lab2b`).
3. It compares that with `electronics_lab.canvas_grades` (what it last set) and only sends the grades
   that changed (`posted_grade = "NN%"`). Labs a student has not started are left alone in Canvas.
4. The user id is matched to the Canvas **login_id** of a student in the course (*Personer*).
   `USER_MAP` overrides the match: `aq5772=Teststudent` grades the teacher's test id on the
   course's test student. Remove it when real students use the app.

The assignments need points possible above 0 (e.g. 100): a percent grade is score / points, so with
0 points Canvas stores every grade as 0 %. The sync skips such an assignment and logs a warning.

Unpublished assignments cannot be graded (Canvas answers 403); the sync logs that once and retries
on every pass, so grades appear on the first pass after the assignment is published.

## Run

```sh
cp .env.example .env    # fill in CANVAS_TOKEN and DATABASE_URL
npm install
node sync.js --dry-run  # show what would be set
node sync.js --once     # one pass
node sync.js            # run forever
./deploy.sh             # run it on lgh as a container
```

Tables: see `../server/schema.sql`.
