export const mockConfig = {
  id: 'hsbc-gbp-nostro-001',
  name: 'HSBC GBP Nostro — MT940',
  status: 'in-progress',
  steps: [
    { number: 1, name: 'Ingestion & Metadata',  tier: 'AUTO',   status: 'complete', duration: '12s' },
    { number: 2, name: 'Format Detection',       tier: 'AUTO',   status: 'complete', duration: '8s'  },
    { number: 3, name: 'Schema Profiling',       tier: 'HITL-T', status: 'active',   duration: null  },
    { number: 4, name: 'Account Pairing',        tier: 'HITL-T', status: 'pending',  duration: null  },
    { number: 5, name: 'Sidedness Detection',    tier: 'AUTO',   status: 'pending',  duration: null  },
    { number: 6, name: 'Balance Processing',     tier: 'AUTO',   status: 'pending',  duration: null  },
    { number: 7, name: 'Default Values',         tier: 'AUTO',   status: 'pending',  duration: null  },
    { number: 8, name: 'Policy & Tolerances',    tier: 'HITL-R', status: 'pending',  duration: null  },
  ],
  agentConfidence: 91,
  progress: { current: 12, total: 15 },
};

export const mockActivityLog = [
  { id: '1', timestamp: '14:32:01', status: 'complete', message: 'SHA-256 checksum verified (a3f9...d12b)' },
  { id: '2', timestamp: '14:32:01', status: 'complete', message: 'File format detected: MT940 | Confidence: 98%' },
  { id: '3', timestamp: '14:32:02', status: 'complete', message: 'Encoding: UTF-8 confirmed' },
  { id: '4', timestamp: '14:32:02', status: 'complete', message: 'Cash classification: confirmed | Routing via SWIFT adapter' },
  { id: '5', timestamp: '14:32:03', status: 'running',  message: 'Extracting IBANs from :25: fields...' },
];

export const mockFieldEvidence = [
  { column: 'TxRef2',  sampleValues: 'FX-20260414-001, INT-20260413-887', dataType: 'String',  nullPercent: '2%' },
  { column: 'Amt',     sampleValues: '1250.00, -450.75, 3200.00',          dataType: 'Decimal', nullPercent: '0%' },
  { column: 'ValDt',   sampleValues: '2026-04-14, 2026-04-13',             dataType: 'Date',    nullPercent: '0%' },
];

export const mockHITLTEvent = {
  fieldName: 'TxRef2',
  recommendation: 'Transaction Reference 2',
  confidence: 73,
  alternatives: ['Narrative', 'Reference Number', 'Custom Field...'],
  rationale: 'Matched based on alphanumeric pattern similarity to Reference fields in 14 prior configurations.',
  sampleValues: ['FX-20260414-001', 'INT-20260413-887', 'FX-20260412-334'],
};
