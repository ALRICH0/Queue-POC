# Campus Finance Queue

A queue-management MVP for a campus finance office. Students can sign in and get tickets online; staff manage a live queue; a lobby display updates in real time; administrators configure weekly capacity and office accounts.

## Stack

- React, TypeScript, Vite, and Socket.IO client
- Node.js, Express, TypeScript, MySQL, Socket.IO, JWT
- Brevo transactional email API or Nodemailer SMTP for ticket updates

## Requirements

- Node.js 20 or later and npm
- MySQL 8

## Start locally

### Open the user interface

This is a React + TypeScript app. **Do not use the VS Code Live Server "Go Live" button on `frontend\index.html`**: Live Server serves the source files as plain HTML and cannot compile the React/TypeScript entry point, so the page appears blank.

For a simple UI preview, from the project root run:

```powershell
npm run ui
```

Then open `http://localhost:4173/finance-queue/`. You can also press `Ctrl+Shift+P`, choose **Tasks: Run Task**, then **Build and preview Campus Queue UI**. This builds the frontend and serves the interface without needing the database. Sign-in and live data require the API and MySQL setup below.

For hot reload while developing, run `npm run dev:web` and open `http://localhost:5173/finance-queue/`.

### Start the full system

1. Create the database and initial service/capacity settings:

   ```powershell
   Get-Content backend\sql\schema.sql | mysql -u root -p
   ```

   For an existing database, apply each new SQL file in `backend\sql\migrations` once. For example:

   ```powershell
   Get-Content backend\sql\migrations\20261108_profile_pictures.sql | mysql -u root -p campus_queue
   Get-Content backend\sql\migrations\20261108_reusable_cancelled_ticket_numbers.sql | mysql -u root -p campus_queue
   Get-Content backend\sql\migrations\20261109_counter_transaction_types.sql | mysql -u root -p campus_queue
   ```

2. Copy `backend\.env.example` to `backend\.env` and set MySQL credentials and a unique JWT secret (at least 32 characters). To send student email notifications, create a free [Brevo](https://www.brevo.com/) account, verify a sender address, generate an API key, then set `BREVO_API_KEY` and `EMAIL_FROM` in `backend\.env`. Brevo is listed as Sendinblue in the [Public APIs email directory](https://github.com/public-apis/public-apis#email). If `BREVO_API_KEY` is blank, the app uses SMTP when `SMTP_HOST` is configured. Without either provider, queue actions still work and the API logs that email was not sent.

   Students are emailed when their ticket is created, called or recalled, completed, transferred back to the waiting queue, or rescheduled. Email delivery errors are logged by the API and do not block queue actions.

   From PowerShell at the project root:

   ```powershell
   Copy-Item backend\.env.example backend\.env
   notepad backend\.env
   ```

   In `backend\.env`, replace the JWT placeholder with a random secret and set `DB_USER`, `DB_PASSWORD`, `DB_HOST`, and `DB_NAME` to match your MySQL setup. The `.env.example` credentials are examples, not automatically created MySQL credentials.

3. Install dependencies and create the first administrator. Set the seed values only in the current terminal; do not commit credentials:

   ```powershell
   npm install
   $env:ADMIN_USERNAME = "queue-admin"
   $env:ADMIN_NAME = "Finance Administrator"
   $env:ADMIN_PASSWORD = "replace-with-a-unique-12-character-password"
   npm run seed:admin -w backend
   Remove-Item Env:ADMIN_USERNAME, Env:ADMIN_NAME, Env:ADMIN_PASSWORD
   ```

4. Start the app and API:

   ```powershell
   npm run dev
   ```

   Student and staff portal during development: `http://localhost:5173/finance-queue/`. Lobby queue display: `http://localhost:5173/finance-queue/display`. The API uses port 4000 by default and is proxied through the frontend during development.

   To serve the built site through XAMPP at `http://localhost/finance-queue/`, run `npm run build -w frontend`, then copy the contents of `frontend\dist` to `C:\xampp\htdocs\finance-queue`. The included `.htaccess` enables direct loading of the display and history routes.

### Check database connectivity

Start the backend from the project root:

```powershell
npm run dev -w backend
```

In a second PowerShell terminal, run:

```powershell
Invoke-RestMethod http://localhost:4000/api/health
```

`status : ok` means the API connected to the configured MySQL database and ran `SELECT 1`. If the backend reports missing or invalid variables, check `backend\.env`. If the health request returns HTTP 500, verify that MySQL is running, the credentials/database in `backend\.env` are correct, and `backend\sql\schema.sql` has been run.

## Initial data and operation

- Students can register from the sign-in page with a student ID, name, email, and password (at least 12 characters). Student IDs are unique; registration does not verify student identity against the institution's roster. Admins can also provision accounts from the overview or import them into `students` from the institution's trusted student system.
- Admins can add, edit, deactivate, and delete staff, counters, and services, as well as manage weekday capacity. Services with ticket history cannot be deleted; deactivate them instead. The included default capacity is 300 for Monday, 250 for Tuesday through Friday, and closed on weekends; edit these rules to match office hours.
- Students receive the earliest date with configured capacity. Cashiers can move waiting tickets to another open date with remaining capacity.
- New ticket numbers use `WEEKDAY-NNNN`, for example `MON-0001`. Each weekday has a unique, continuing sequence so ticket numbers stay unique across scheduled dates. Existing tickets retain the format they were issued with.
- Queue capacity and sequence allocation are performed inside transactions. Cancelling a ticket is represented in the database status enum, although a cancellation control is not included in this MVP.
- Staff must complete or transfer a serving ticket before calling the next student at that counter.
- Staff can edit the service date of waiting tickets in History or permanently delete tickets; deleting a ticket also removes its associated audit entries.
- Queue status events are broadcast over Socket.IO to the public display. The display is public and shows ticket numbers, service names, and counters only.

## Useful commands

```powershell
npm run build
npm run dev
npm run seed:admin -w backend
```
