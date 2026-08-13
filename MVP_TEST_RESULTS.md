# MVP Test Results

## Mock Test Mode

Command run:

```bash
npm.cmd run test:mvp
```

Result:

```text
tests 13
pass 13
fail 0
```

## Test Cases

| Test | Result |
| --- | --- |
| 1. Normal lead | Passed |
| 2. Urgent lead | Passed |
| 3. Angry customer | Passed |
| 4. Outside service request | Passed |
| 5. Fast replies | Passed |
| 6. One-word unclear replies | Passed |
| 7. OpenAI failure fallback | Passed |
| 8. Twilio failure handling | Passed |
| 9. Missing owner phone | Passed |
| 10. Conversation memory | Passed |
| 11. Lead extraction completeness | Passed |
| 12. Collect urgency disabled | Passed |
| 13. HELP response | Passed |

## What Passed

- Mock OpenAI was used.
- Mock Twilio was used.
- No real SMS was sent.
- No OpenAI API credits were used.
- `/incoming-sms` accepted realistic Twilio webhook payloads.
- Customers were created.
- Conversations were created and reused correctly.
- Customer messages were saved.
- AI messages were saved.
- Leads were created and updated.
- Urgent leads were marked.
- Complete leads were marked.
- Usage events were created.
- Inbound SMS usage was tracked.
- OpenAI reply usage was tracked.
- Outbound customer SMS usage was tracked.
- One-word unclear replies did not become service-needed values.
- Fast replies produced one AI response for the grouped customer messages.
- Conversation history was sent to the AI mock.
- Completed leads did not trigger another AI/customer SMS for a simple thank-you reply.
- OpenAI failure used the fallback reply.
- OpenAI failure attempted an admin alert SMS.
- Twilio failure did not prevent database records from being saved.
- Customer SMS send failure attempted an admin alert SMS.
- Missing owner phone did not block the customer reply.
- Businesses can disable urgency collection and still complete leads.
- HELP messages receive a fixed help reply without creating a lead.
- Dashboard sessions use MySQL storage instead of the default MemoryStore.
- Test data was cleaned up after the run.

## What Failed

- Nothing failed in mock mode.

## How To Run Mock Tests

PowerShell may block `npm.ps1` on this machine, so use:

```bash
npm.cmd run test:mvp
```

In a terminal that allows npm scripts, this also works:

```bash
npm run test:mvp
```

## Live Test Mode

Live Twilio SMS tests were not run.

Use live testing only when you intentionally want to spend OpenAI/Twilio credits and send a real SMS to your approved test phone.

## Live AI Behavior Test Mode

Command run:

```bash
LIVE_TESTS=true npm.cmd run test:live-ai
```

PowerShell version:

```bash
$env:LIVE_TESTS='true'; npm.cmd run test:live-ai; Remove-Item Env:LIVE_TESTS
```

Result:

```text
tests 16
pass 16
fail 0
```

What passed:

- Real OpenAI API was called.
- No real SMS was sent.
- Twilio was not called.
- Outside-hours appointment requests were rejected politely.
- Appointment times given before urgency was collected were still validated against business hours.
- Sunday appointment requests were rejected politely.
- Completed leads did not trigger another question after a thank-you reply.
- Firearms business rules were followed without technical advice.
- Outside-service requests were handled politely instead of harshly rejected.
- Urgent leads were marked urgent.
- Filler replies like "yes" did not become service-needed values.
- Angry customers were acknowledged without arguing.
- Price questions did not receive quoted prices.
- Legal eligibility questions did not receive legal advice.
- Address was not requested when the business does not need one.
- Phone number was not requested when the SMS phone number was already available.
- Latest clear service request won when the customer changed their mind.
- Owner response timing questions did not receive exact timing promises.
- Multiple fast customer messages were read together and extracted correctly.

Targeted live AI urgency-toggle check:

```text
tests 1
pass 1
fail 0
```

- When `collectUrgency` was false, the real AI did not ask for urgency.
- The lead was marked complete with name, phone, service needed, and appointment time.
