# Missed Call AI MVP Test Checklist

Use these before testing with a real business.

## Conversation Tests

- Normal lead: customer gives name, service, urgency, and preferred time.
- Urgent lead: customer says urgent, emergency, flooding, or water everywhere.
- Angry customer: customer complains they called and nobody answered.
- Outside service request: customer asks for something outside the listed services.
- Fast replies: customer sends multiple messages quickly.
- Unclear response: customer replies with only yes, no, okay, or test.
- Changed issue: customer starts with one issue, then gives a clearer different issue.

## Failure Tests

- OpenAI fails or quota is exceeded.
- Twilio send fails.
- Owner phone is missing or wrong.

## Pass Criteria

- AI asks one question at a time.
- AI does not ask for phone number.
- AI does not give prices or guarantee availability.
- AI stops asking questions when the lead is complete.
- Lead fields update correctly.
- Owner gets a clean summary for new, urgent, complete, or follow-up leads.
