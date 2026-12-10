const { randomUUID } = require('node:crypto');

const REASONS = new Set(['harassment', 'hate', 'spam', 'privacy', 'threat', 'other']);
const DECISIONS = new Set(['dismissed', 'reviewed']);
const EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const REPORT_WINDOW_MS = 60 * 60 * 1000;
const REPORT_LIMIT = 10;

function boundedString(value, max) {
  return typeof value === 'string' && value.length <= max ? value.trim() : '';
}

function mountModeration(app, {
  enabled, database, requireAuth, originAllowed, eligibleReporter, canReview,
  getVisibleMessage, now = Date.now
}) {
  const prefix = '/api/moderation/reports';
  app.use('/api/moderation', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!enabled) return res.status(404).json({ error: 'Reporting is unavailable.' });
    next();
  });
  if (!enabled) return;
  app.get('/api/moderation/status', requireAuth, (req, res) => {
    const user = req.minecordUser;
    return res.json({ enabled: eligibleReporter(user), canReview: canReview(user) });
  });
  const reporterAttempts = new Map();
  function expireEvidence() {
    database.expireModerationEvidence(now() - EVIDENCE_AGE_MS);
  }
  // Prune on activation as well as at intervals; do not log report content.
  try { expireEvidence(); } catch { console.warn('[moderation] Evidence cleanup unavailable.'); }
  setInterval(() => {
    const cutoff = now() - REPORT_WINDOW_MS;
    for (const [id, entry] of reporterAttempts) {
      if (entry.start <= cutoff) reporterAttempts.delete(id);
    }
    try { expireEvidence(); } catch { console.warn('[moderation] Evidence cleanup unavailable.'); }
  }, 60 * 60 * 1000).unref();

  function owner(req, res, next) {
    if (!canReview(req.minecordUser)) return res.status(403).json({ error: 'Moderator access required.' });
    next();
  }
  function sameOrigin(req, res, next) {
    if (!originAllowed(req)) return res.status(403).json({ error: 'Request origin is not allowed.' });
    next();
  }
  function unavailable(res) {
    return res.status(503).json({ error: 'Reporting is temporarily unavailable.' });
  }
  function limited(res) {
    return res.set('Retry-After', '3600').status(429).json({ error: 'Too many reports. Please wait and try again.' });
  }

  app.post(prefix, requireAuth, sameOrigin, (req, res) => {
    const user = req.minecordUser;
    if (!eligibleReporter(user)) return res.status(403).json({ error: 'Finish onboarding before reporting.' });
    const at = now();
    let attempts = reporterAttempts.get(user.id);
    if (!attempts || attempts.start <= at - REPORT_WINDOW_MS) {
      attempts = { start: at, count: 0 };
      reporterAttempts.set(user.id, attempts);
    }
    if (++attempts.count > 30) return limited(res);
    const { kind, reason, description } = req.body ?? {};
    const scope = boundedString(req.body?.scope, 120);
    const messageId = boundedString(req.body?.messageId, 80);
    if (!['channel', 'dm'].includes(kind) || !REASONS.has(reason) || !scope ||
        !/^[a-z\d-]{1,80}$/i.test(messageId) ||
        (description !== undefined && (typeof description !== 'string' || description.length > 500))) {
      return res.status(400).json({ error: 'Choose a valid message and report reason.' });
    }
    const evidence = getVisibleMessage(user, kind, scope, messageId);
    // Same response whether the message does not exist or belongs to another conversation.
    if (!evidence) return res.status(404).json({ error: 'Message not found.' });
    try {
      const result = database.fileModerationReport({
        id: randomUUID(), reporterId: user.id, kind, messageId, reason,
        description: description?.trim() || null, evidence, at,
        since: at - REPORT_WINDOW_MS, limit: REPORT_LIMIT
      });
      if (result.rateLimited) return limited(res);
      return res.status(result.created ? 201 : 200).json({ reportId: result.id, status: result.status });
    } catch {
      return unavailable(res);
    }
  });

  app.get(prefix, requireAuth, owner, (_req, res) => {
    try {
      return res.json({ reports: database.listPendingModerationReports(now() - EVIDENCE_AGE_MS) });
    } catch {
      return unavailable(res);
    }
  });

  app.post(prefix + '/:reportId/resolve', requireAuth, owner, sameOrigin, (req, res) => {
    const { reportId } = req.params;
    const decision = req.body?.decision;
    if (!/^[0-9a-f-]{36}$/i.test(reportId) || !DECISIONS.has(decision)) {
      return res.status(400).json({ error: 'Choose a valid report and review outcome.' });
    }
    try {
      const result = database.resolveModerationReport(reportId, req.minecordUser.id, decision, now());
      if (!result) return res.status(404).json({ error: 'Report not found.' });
      if (result.status !== decision) return res.status(409).json({ error: 'Report already resolved.' });
      return res.json({ reportId, status: result.status });
    } catch {
      return unavailable(res);
    }
  });
}

module.exports = { mountModeration };
