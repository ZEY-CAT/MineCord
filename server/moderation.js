const { randomUUID } = require('node:crypto');

const REASONS = new Set(['harassment', 'hate', 'spam', 'privacy', 'threat', 'other']);
const MESSAGE_KINDS = new Set(['channel', 'dm', 'group']);
const IDENTIFIER = /^[a-z0-9_-]{1,80}$/i;
const SERVER_REPORT_FIELDS = new Set(['kind', 'scope', 'reason', 'description']);
const DECISIONS = new Set(['dismissed', 'reviewed', 'removed']);
const EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const REPORT_WINDOW_MS = 60 * 60 * 1000;
const REPORT_LIMIT = 10;

function boundedString(value, max) {
  return typeof value === 'string' && value.length <= max ? value.trim() : '';
}

function mountModeration(app, {
  enabled, database, requireAuth, originAllowed, eligibleReporter, reviewAccess,
  getVisibleMessage, getVisibleProfile, getVisibleServer, prepareRemove, notifyRemoval, groupReadiness, now = Date.now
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
    return res.json({ enabled: eligibleReporter(user), canReview: Boolean(reviewAccess(user)) });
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

  function reviewer(req, res, next) {
    req.moderationAccess = reviewAccess(req.minecordUser);
    if (!req.moderationAccess) return res.status(403).json({ error: 'Moderator access required.' });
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
    const profile = kind === 'user';
    const wholeServer = kind === 'server';
    const subjectId = boundedString(req.body?.subjectId, 80);
    const subjectUsername = boundedString(req.body?.subjectUsername, 32);
    const hasSubjectId = req.body?.subjectId !== undefined;
    const hasSubjectUsername = req.body?.subjectUsername !== undefined;
    if (!REASONS.has(reason) ||
        (description !== undefined && (typeof description !== 'string' || description.length > 500))) {
      return res.status(400).json({ error: 'Choose a valid report reason.' });
    }
    let evidence;
    if (profile) {
      if (req.body?.scope !== undefined || req.body?.messageId !== undefined ||
          hasSubjectId === hasSubjectUsername ||
          (hasSubjectId && !IDENTIFIER.test(subjectId)) || (hasSubjectUsername && !subjectUsername)) {
        return res.status(400).json({ error: 'Choose a valid account to report.' });
      }
      evidence = getVisibleProfile(user, { subjectId, subjectUsername });
    } else if (wholeServer) {
      if (!IDENTIFIER.test(scope) || req.body.scope !== scope ||
          Object.keys(req.body).some(field => !SERVER_REPORT_FIELDS.has(field))) {
        return res.status(400).json({ error: 'Choose a valid server to report.' });
      }
      evidence = getVisibleServer(user, scope);
    } else {
      if (!MESSAGE_KINDS.has(kind) || !scope || !IDENTIFIER.test(messageId) || hasSubjectId || hasSubjectUsername) {
        return res.status(400).json({ error: 'Choose a valid message to report.' });
      }
      evidence = getVisibleMessage(user, kind, scope, messageId);
    }
    // Inaccessible, missing, and self targets share the same response.
    if (!evidence) return res.status(404).json({ error: profile ? 'Account not found.' : wholeServer ? 'Server not found.' : 'Message not found.' });
    try {
      const result = database.fileModerationReport({
        id: randomUUID(), reporterId: user.id, kind, messageId, reason,
        description: description?.trim() || null, evidence, at,
        since: at - REPORT_WINDOW_MS, limit: REPORT_LIMIT, evidenceCutoff: at - EVIDENCE_AGE_MS
      });
      if (result.rateLimited) return limited(res);
      return res.status(result.created ? 201 : 200).json({ reportId: result.id, status: result.status });
    } catch {
      return unavailable(res);
    }
  });

  app.get(prefix, requireAuth, reviewer, (req, res) => {
    try {
      return res.json({ reports: database.listPendingModerationReports(now() - EVIDENCE_AGE_MS, req.moderationAccess, groupReadiness) });
    } catch {
      return unavailable(res);
    }
  });

  app.post(prefix + '/:reportId/resolve', requireAuth, sameOrigin, reviewer, (req, res) => {
    const { reportId } = req.params;
    const decision = req.body?.decision;
    if (!/^[0-9a-f-]{36}$/i.test(reportId) || !DECISIONS.has(decision)) {
      return res.status(400).json({ error: 'Choose a valid report and review outcome.' });
    }
    let result;
    try {
      const at = now();
      result = database.resolveModerationReport({
        reportId, actorId: req.minecordUser.id, decision, at, cutoff: at - EVIDENCE_AGE_MS,
        access: req.moderationAccess, prepareRemove, groupReadiness
      });
    } catch {
      return unavailable(res);
    }
    if (!result) return res.status(404).json({ error: 'Report not found.' });
    if (result.problem) return res.status(409).json({
      code: result.problem,
      error: result.problem === 'message_changed'
        ? 'The message changed after this report. Review the report without removing it.'
        : 'The reported message is no longer available for removal.'
    });
    if (result.status !== decision) return res.status(409).json({ error: 'Report already resolved.' });
    if (result.mutation) {
      try { notifyRemoval(result.mutation); } catch { console.warn('[moderation] Message removal notification unavailable.'); }
    }
    return res.json({ reportId, status: result.status });
  });
}

module.exports = { mountModeration };
