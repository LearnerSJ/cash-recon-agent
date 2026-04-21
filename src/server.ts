import express from 'express';
import {
  handleIngest,
  handleGetStatus,
  handleGetStepDetail,
  handleGetHITLPayload,
  handleResolveHITL,
  handleGetDraft,
  handleGetAuditTrail,
} from './api/routes.js';

const app = express();
app.use(express.json());

// POST /api/pipeline/ingest
app.post('/api/pipeline/ingest', async (req, res) => {
  const result = await handleIngest(req.body);
  res.status(result.statusCode).json(result.body);
});

// GET /api/pipeline/:ingestionId/status
app.get('/api/pipeline/:ingestionId/status', async (req, res) => {
  const result = await handleGetStatus(req.params.ingestionId);
  res.status(result.statusCode).json(result.body);
});

// GET /api/pipeline/:ingestionId/step/:stepNumber
app.get('/api/pipeline/:ingestionId/step/:stepNumber', async (req, res) => {
  const result = await handleGetStepDetail(
    req.params.ingestionId,
    parseInt(req.params.stepNumber, 10),
  );
  res.status(result.statusCode).json(result.body);
});

// GET /api/pipeline/:ingestionId/hitl/:stepNumber
app.get('/api/pipeline/:ingestionId/hitl/:stepNumber', async (req, res) => {
  const result = await handleGetHITLPayload(
    req.params.ingestionId,
    parseInt(req.params.stepNumber, 10),
  );
  res.status(result.statusCode).json(result.body);
});

// POST /api/pipeline/:ingestionId/hitl/:stepNumber/resolve
app.post('/api/pipeline/:ingestionId/hitl/:stepNumber/resolve', async (req, res) => {
  const result = await handleResolveHITL(
    req.params.ingestionId,
    parseInt(req.params.stepNumber, 10),
    req.body,
  );
  res.status(result.statusCode).json(result.body);
});

// GET /api/pipeline/:ingestionId/draft
app.get('/api/pipeline/:ingestionId/draft', async (req, res) => {
  const result = await handleGetDraft(req.params.ingestionId);
  res.status(result.statusCode).json(result.body);
});

// GET /api/pipeline/:ingestionId/audit
app.get('/api/pipeline/:ingestionId/audit', async (req, res) => {
  const result = await handleGetAuditTrail(req.params.ingestionId);
  res.status(result.statusCode).json(result.body);
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
