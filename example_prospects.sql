USE `missed_call_ai`;

SET @seed_business_id := (SELECT `id` FROM `businesses` ORDER BY `id` ASC LIMIT 1);

INSERT INTO `prospects`
(`business_id`, `company_name`, `contact_name`, `title`, `email`, `phone`, `website`, `source_url`, `industry`, `location`, `source`, `pain_points`, `notes`, `status`, `fit_score`, `score_reasoning`, `recommended_action`, `outreach_drafts`)
VALUES
(
  @seed_business_id,
  'Lakeview Plumbing & Drain',
  'Jordan Lee',
  'Owner',
  'jordan@lakeview-plumbing.example',
  '+15550101001',
  'https://lakeview-plumbing.example',
  'https://lakeview-plumbing.example/services',
  'Plumbing and Drain Services',
  'Orlando, FL',
  'Fictional portfolio sample',
  'Emergency plumbing requests can create high-intent missed calls after hours.',
  'Synthetic record created only to demonstrate the dashboard and import workflow.',
  'Draft Ready',
  91,
  'Strong fictional fit because the company receives urgent, phone-driven service requests.',
  'Review a short missed-call recovery demo message.',
  JSON_OBJECT(
    'email', JSON_OBJECT(
      'subject', 'Missed plumbing calls after hours',
      'body', 'Hi Jordan, I built a missed-call text assistant for service businesses. When a call is missed, it can help collect the customer issue and preferred timing for human follow-up. Would a quick demo be useful?'
    ),
    'facebook_nextdoor', 'Hi Jordan, I built a simple missed-call text assistant for service businesses. Open to a quick demo?',
    'follow_up', JSON_OBJECT(
      'subject', 'Following up on missed-call recovery',
      'body', 'Hi Jordan, checking whether a quick missed-call recovery demo would be useful for Lakeview Plumbing & Drain.'
    )
  )
),
(
  @seed_business_id,
  'Sunrise Heating & Air',
  'Morgan Patel',
  'Operations Manager',
  'morgan@sunrise-hvac.example',
  '+15550101002',
  'https://sunrise-hvac.example',
  'https://sunrise-hvac.example/contact',
  'HVAC',
  'Central Florida',
  'Fictional portfolio sample',
  'Seasonal demand can create call spikes during cooling emergencies.',
  'Synthetic record created only to demonstrate prospect scoring and follow-up tracking.',
  'Not Contacted',
  86,
  'Good fictional fit because HVAC requests are often time-sensitive and phone-driven.',
  'Prepare a short operations-focused demo invitation.',
  NULL
),
(
  @seed_business_id,
  'Central City Electric',
  NULL,
  NULL,
  NULL,
  '+15550101003',
  'https://central-city-electric.example',
  'https://central-city-electric.example',
  'Electrical Contractor',
  'Orlando, FL',
  'Fictional portfolio sample',
  'Small crews may be unable to answer every call while working on site.',
  'Synthetic record with intentionally blank contact fields to demonstrate honest missing-data handling.',
  'Not Contacted',
  NULL,
  NULL,
  'Verify a contact before creating outreach.',
  NULL
);

INSERT INTO `outreach_activity`
(`prospect_id`, `activity_type`, `direction`, `summary`, `body`, `metadata`)
SELECT
  `id`,
  'research_note',
  NULL,
  'Fictional portfolio sample',
  'This record is synthetic and is included only to demonstrate the prospecting workflow.',
  JSON_OBJECT('synthetic', true, 'human_review_required', true)
FROM `prospects`
WHERE `company_name` IN (
  'Lakeview Plumbing & Drain',
  'Sunrise Heating & Air',
  'Central City Electric'
);
