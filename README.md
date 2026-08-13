# Missed Call AI

Missed Call AI is a full-stack Node.js project I built to learn how a small service business could manage SMS conversations after missing a customer call. The app receives customer texts through a Twilio webhook, stores the conversation in MySQL, uses OpenAI structured outputs to extract lead details and draft a reply, and shows the results in a private dashboard.

The current version focuses on the SMS lead-capture workflow. A customer enters the workflow by texting the Twilio number. Detecting an unanswered voice call and automatically starting the first text would require an additional Twilio Voice integration, which is not part of this version yet.

## How It Works

```text
Customer sends SMS
        |
        v
Twilio webhook and signature validation
        |
        v
Message and conversation saved in MySQL
        |
        v
Rapid messages grouped into one request
        |
        v
OpenAI extracts lead fields and drafts a reply
        |
        v
Reply sent through Twilio
        |
        +--> Owner alert for important leads
        |
        v
Lead, conversation, and usage data shown in dashboard
```

## Main Features

- Private admin dashboard with session-based authentication
- Inbound Twilio SMS webhook with signature validation
- Conversation history and lead tracking in MySQL
- AI-assisted replies using structured JSON output
- Lead extraction for name, service, urgency, preferred time, and summary
- Rapid-message grouping so several short texts can be handled together
- STOP-style opt-out handling and a fixed HELP response
- Fallback behavior when OpenAI or Twilio fails
- Owner notifications for new, urgent, complete, or updated leads
- Estimated Twilio and OpenAI usage tracking
- Prospecting CRM with CSV import previews and duplicate checks
- AI prospect scoring, outreach drafts, reply classification, and follow-up tasks

## Tech Stack

- Node.js and Express
- MySQL and `mysql2`
- Twilio Programmable Messaging
- OpenAI Responses API
- HTML, CSS, and vanilla JavaScript
- `express-session` with a MySQL session store
- `bcryptjs`
- Node's built-in test runner

## Project Structure

```text
.
├── public/                    Dashboard and login frontend
├── tests/                     Integration and AI behavior tests
├── docs/screenshots/          Sanitized project screenshots
├── index.js                   Express app, auth, dashboard APIs, and SMS webhook
├── aiClient.js                SMS reply generation and structured lead extraction
├── prospectRoutes.js          Prospecting, imports, follow-ups, and activity routes
├── prospectAiClient.js        Prospect scoring, outreach drafts, and reply classification
├── twilioClient.js            Outbound SMS client
├── usageTracker.js            Estimated API and SMS usage tracking
├── db.js                      MySQL connection pool
├── schema.sql                 Database schema
├── example_prospects.sql      Fictional seed data for the prospecting dashboard
├── .env.example               Required environment-variable names
└── package.json               Dependencies and scripts
```

## Security and Data Handling

The project includes several controls I added while building the MVP:

- Twilio request-signature validation for the public SMS webhook
- Password hashing with bcrypt
- HTTP-only, same-site session cookies
- MySQL-backed session storage
- Parameterized SQL queries
- HTML escaping before dashboard values are rendered
- Environment variables for credentials and private configuration
- Opt-out tracking for inbound SMS conversations

The repository only contains fictional sample data. Real API keys, passwords, customer conversations, phone numbers, and pilot records should never be committed.

This is still a student MVP rather than a production SaaS platform. Before a real deployment, I would add stronger request validation, CSRF protection, security headers, persistent rate limiting, monitoring, and a formal data-retention policy.

## Testing

The project contains three test areas:

- **MVP integration tests:** 13 mock tests covering lead creation, message grouping, conversation memory, urgency handling, opt-outs/help behavior, and OpenAI/Twilio failure paths.
- **Prospecting tests:** 17 test cases covering CRUD operations, imports, duplicate detection, scoring, drafts, classifications, follow-ups, authentication, and deletion behavior.
- **Live AI behavior tests:** a 16-test main suite plus one separate urgency-toggle case. These tests call the real OpenAI API but do not send real SMS messages.

The most recent recorded results are in [`MVP_TEST_RESULTS.md`](MVP_TEST_RESULTS.md).

```bash
npm run test:mvp
npm run test:prospecting
```

Live AI tests are intentionally opt-in because they use API credits:

```bash
LIVE_TESTS=true npm run test:live-ai
```

## Running Locally

### 1. Install dependencies

```bash
npm install
```

### 2. Create your environment file

```bash
cp .env.example .env
```

Fill in the local database, Twilio, OpenAI, admin-login, and webhook values. Do not commit `.env`.

### 3. Create the database

```bash
mysql -u root -p < schema.sql
```

Optional fictional prospect data:

```bash
mysql -u root -p missed_call_ai < example_prospects.sql
```

### 4. Start the server

```bash
npm start
```

Open the dashboard login page at:

```text
http://localhost:3000/login
```

## Environment Variables

```text
DB_HOST
DB_USER
DB_PASSWORD
DB_NAME
PORT
TWILIO_ACCOUNT_SID
TWILIO_AUTH_TOKEN
TWILIO_PHONE_NUMBER
OPENAI_API_KEY
ADMIN_USERNAME
ADMIN_PASSWORD_HASH
SESSION_SECRET
PUBLIC_WEBHOOK_BASE_URL
```

## What I Learned

This project gave me experience connecting an Express backend, a relational database, third-party APIs, authentication, structured AI output, automated tests, and a custom frontend in one application. The hardest parts were keeping conversation context consistent, grouping fast customer messages, handling service failures without losing records, and preventing the AI from inventing lead details.

## Next Steps

- Add a Twilio Voice status callback to detect unanswered calls and initiate the SMS workflow
- Add sanitized dashboard screenshots and a short demo video
- Add automated CI for the mock test suites
- Improve production security and deployment configuration
- Break the larger route files into smaller modules
