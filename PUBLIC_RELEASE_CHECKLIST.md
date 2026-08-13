# Public Release Checklist

Before pushing this project to a public GitHub repository:

- [ ] Confirm `.env`, `.git`, `node_modules`, and log files are absent.
- [ ] Confirm all screenshots use fictional names, phone numbers, messages, and businesses.
- [ ] Run a secret scan or GitHub push-protection check.
- [ ] Create a local `.env` from `.env.example`; never commit the completed file.
- [ ] Run `npm install`.
- [ ] Run `npm run test:mvp` against a disposable local test database.
- [ ] Run `npm run test:prospecting` against a disposable local test database.
- [ ] Run live AI tests only when intentionally using API credits.
- [ ] Add two to four sanitized screenshots under `docs/screenshots/`.
- [ ] Confirm the README does not claim automatic missed-call detection until the Twilio Voice trigger exists.
- [ ] Initialize a new Git history rather than pushing the old `.git` directory.
