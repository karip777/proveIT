import express, { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { config } from '../config';
import { prisma } from '../lib/prisma';
import { supabaseAdmin, supabaseAnon } from '../lib/supabase';
import { sharedStyles, escapeHtml, formatDate } from '../lib/htmlShared';
import { getDisplayUrl, getDisplayUrls } from '../lib/storage';
import { isValidUuid } from '../lib/errors';

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again in 15 minutes.' },
});

interface AdminLocals {
  adminUser: { id: string; email: string | undefined; role: string };
  csrfToken: string;
}

export const adminDashboardRouter = Router();

const COOKIE_NAME = 'proveit_admin_sid';

// ==================== Database-backed session store ====================
// Sessions persist in PostgreSQL via Prisma — survives restarts, works across containers.
// Session IDs are rotated periodically (not on every request — avoids race conditions
// when the browser fires concurrent requests for page + assets).

const SESSION_TTL_MS = 60 * 60 * 1000;        // absolute: 1 hour
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;       // idle: 30 minutes
const ROTATION_INTERVAL_MS = 15 * 60 * 1000;  // rotate session ID every 15 min

function generateSessionId(): string {
  return crypto.randomBytes(32).toString('hex');
}

function sessionExpiry(): Date {
  return new Date(Date.now() + SESSION_TTL_MS);
}

function setSessionCookie(res: Response, sid: string): void {
  res.cookie(COOKIE_NAME, sid, {
    httpOnly: true,
    secure: config.nodeEnv === 'production',
    sameSite: 'strict',
    maxAge: SESSION_TTL_MS,
    path: '/admin',
  });
}

function clearSessionCookies(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: '/admin' });
}

function csrfTokensMatch(submitted: string, stored: string): boolean {
  const a = Buffer.from(submitted, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Prune expired sessions every 10 minutes
setInterval(async () => {
  try {
    await prisma.adminSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  } catch { /* non-fatal */ }
}, 10 * 60_000);

function sendWithCsrf(res: Response, html: string): void {
  const token = (res.locals as AdminLocals).csrfToken;
  if (token) {
    const hiddenInput = `<input type="hidden" name="_csrf" value="${escapeHtml(token)}">`;
    html = html.replace(/<\/form>/gi, hiddenInput + '</form>');
  }
  res.send(html);
}

// ==================== Session middleware ====================

async function dashboardAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const sid = req.cookies?.[COOKIE_NAME];
  if (!sid) { res.redirect('/admin'); return; }

  try {
    const session = await prisma.adminSession.findUnique({ where: { id: sid } });

    const now = new Date();
    if (!session || session.expiresAt < now) {
      if (session) await prisma.adminSession.delete({ where: { id: sid } }).catch(() => {});
      clearSessionCookies(res);
      res.redirect('/admin');
      return;
    }

    // Idle timeout
    if (now.getTime() - session.lastActivityAt.getTime() > IDLE_TIMEOUT_MS) {
      await prisma.adminSession.delete({ where: { id: sid } }).catch(() => {});
      clearSessionCookies(res);
      res.redirect('/admin');
      return;
    }

    // Verify Supabase token is still valid
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(session.supabaseToken);
    if (error || !user) {
      await prisma.adminSession.delete({ where: { id: sid } }).catch(() => {});
      clearSessionCookies(res);
      res.redirect('/admin');
      return;
    }

    // Re-check role, suspension, and deletion in case status changed since login
    const profile = await prisma.profile.findUnique({
      where: { id: user.id },
      select: { role: true, suspendedAt: true, deletedAt: true },
    });

    if (!profile || !['admin', 'moderator'].includes(profile.role) || profile.suspendedAt || profile.deletedAt) {
      await prisma.adminSession.delete({ where: { id: sid } }).catch(() => {});
      clearSessionCookies(res);
      res.redirect('/admin');
      return;
    }

    // Rotate session ID periodically (every ROTATION_INTERVAL_MS)
    const age = now.getTime() - session.lastActivityAt.getTime();
    if (age > ROTATION_INTERVAL_MS) {
      const newSid = generateSessionId();
      await prisma.$transaction([
        prisma.adminSession.delete({ where: { id: sid } }),
        prisma.adminSession.create({
          data: {
            id: newSid,
            userId: session.userId,
            email: user.email,
            role: profile.role,
            supabaseToken: session.supabaseToken,
            csrfToken: session.csrfToken,
            createdAt: session.createdAt,
            lastActivityAt: now,
            expiresAt: session.expiresAt,
          },
        }),
      ]);
      setSessionCookie(res, newSid);
    } else {
      await prisma.adminSession.update({
        where: { id: sid },
        data: { lastActivityAt: now, role: profile.role },
      });
    }

    res.locals.adminUser = { id: user.id, email: user.email, role: profile.role };
    res.locals.csrfToken = session.csrfToken;

    // CSRF verification on state-changing requests
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
      const submittedToken = req.body?._csrf;
      if (!submittedToken || !csrfTokensMatch(submittedToken, session.csrfToken)) {
        res.status(403).send(renderAdminError('Invalid or missing CSRF token. Please try again.'));
        return;
      }
    }

    next();
  } catch {
    clearSessionCookies(res);
    res.redirect('/admin');
  }
}

// ==================== Login ====================

adminDashboardRouter.get('/', (_req, res) => {
  const loginCsrf = crypto.randomBytes(32).toString('hex');
  res.cookie('_login_csrf', loginCsrf, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.nodeEnv === 'production',
    maxAge: 5 * 60_000,
  });
  res.send(renderLoginPage(undefined, loginCsrf));
});

adminDashboardRouter.post('/login', adminLoginLimiter, express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
  const cookieCsrf = req.cookies?._login_csrf;
  const formCsrf = req.body._login_csrf;
  res.clearCookie('_login_csrf');
  if (!cookieCsrf || !formCsrf || !csrfTokensMatch(formCsrf, cookieCsrf)) {
    const newToken = crypto.randomBytes(32).toString('hex');
    res.cookie('_login_csrf', newToken, {
      httpOnly: true, sameSite: 'strict',
      secure: config.nodeEnv === 'production', maxAge: 5 * 60_000,
    });
    res.send(renderLoginPage('Invalid request. Please try again.', newToken));
    return;
  }

  const { email, password } = req.body;

  if (!email || !password) {
    const newToken = crypto.randomBytes(32).toString('hex');
    res.cookie('_login_csrf', newToken, {
      httpOnly: true, sameSite: 'strict',
      secure: config.nodeEnv === 'production', maxAge: 5 * 60_000,
    });
    res.send(renderLoginPage('Email and password are required', newToken));
    return;
  }

  const sendLoginError = (msg: string) => {
      const t = crypto.randomBytes(32).toString('hex');
      res.cookie('_login_csrf', t, {
        httpOnly: true, sameSite: 'strict',
        secure: config.nodeEnv === 'production', maxAge: 5 * 60_000,
      });
      res.send(renderLoginPage(msg, t));
  };

  try {
    const { data, error } = await supabaseAnon.auth.signInWithPassword({ email, password });

    if (error || !data.session) {
      sendLoginError('Invalid credentials');
      return;
    }

    const profile = await prisma.profile.findUnique({
      where: { id: data.user.id },
      select: { role: true, suspendedAt: true, deletedAt: true },
    });

    if (!profile || !['admin', 'moderator'].includes(profile.role)) {
      sendLoginError('Access denied: admin or moderator role required');
      return;
    }

    if (profile.deletedAt) {
      sendLoginError('Account has been deleted');
      return;
    }

    if (profile.suspendedAt) {
      sendLoginError('Account suspended');
      return;
    }

    // Purge any existing sessions for this user (single-session enforcement)
    await prisma.adminSession.deleteMany({ where: { userId: data.user.id } });

    const sid = generateSessionId();
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const now = new Date();

    await prisma.adminSession.create({
      data: {
        id: sid,
        userId: data.user.id,
        email: data.user.email ?? null,
        role: profile.role,
        supabaseToken: data.session.access_token,
        csrfToken,
        createdAt: now,
        lastActivityAt: now,
        expiresAt: sessionExpiry(),
      },
    });

    setSessionCookie(res, sid);
    res.redirect('/admin/dashboard');
  } catch {
    sendLoginError('An error occurred');
  }
});

adminDashboardRouter.post('/logout', dashboardAuth, async (req, res) => {
  const sid = req.cookies?.[COOKIE_NAME];
  if (sid) {
    await prisma.adminSession.delete({ where: { id: sid } }).catch(() => {});
  }
  clearSessionCookies(res);
  res.redirect('/admin');
});

// ==================== Dashboard ====================

adminDashboardRouter.get('/dashboard', dashboardAuth, async (_req, res) => {
  try {
    const [openReports, reviewedReports, totalUsers, suspendedUsers, deletedUsers, totalCaptures, hiddenCaptures] =
      await Promise.all([
        prisma.moderationItem.count({ where: { status: 'OPEN' } }),
        prisma.moderationItem.count({ where: { status: { in: ['REVIEWED', 'DISMISSED'] } } }),
        prisma.profile.count({ where: { deletedAt: null } }),
        prisma.profile.count({ where: { suspendedAt: { not: null }, deletedAt: null } }),
        prisma.profile.count({ where: { deletedAt: { not: null } } }),
        prisma.capture.count(),
        prisma.capture.count({ where: { hiddenAt: { not: null } } }),
      ]);

    const recentItems = await prisma.moderationItem.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: {
        reporter: { select: { username: true, displayName: true } },
      },
    });

    sendWithCsrf(res, renderDashboard({
      stats: { openReports, reviewedReports, totalUsers, suspendedUsers, deletedUsers, totalCaptures, hiddenCaptures },
      recentItems,
    }));
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).send(renderAdminError('Failed to load dashboard'));
  }
});

// ==================== Queue ====================

adminDashboardRouter.get('/queue', dashboardAuth, async (req, res) => {
  try {
    const rawStatus = (req.query.status as string) || 'OPEN';
    const status = ['OPEN', 'REVIEWED', 'DISMISSED'].includes(rawStatus) ? rawStatus : 'OPEN';
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = 20;

    const where: Record<string, unknown> = { status };

    const [items, total] = await Promise.all([
      prisma.moderationItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          reporter: { select: { id: true, username: true, displayName: true } },
          reviewer: { select: { id: true, username: true, displayName: true } },
        },
      }),
      prisma.moderationItem.count({ where }),
    ]);

    sendWithCsrf(res, renderQueuePage({ items, total, page, limit, status }));
  } catch (error) {
    console.error('Queue error:', error);
    res.status(500).send(renderAdminError('Failed to load queue'));
  }
});

adminDashboardRouter.get('/queue/:id', dashboardAuth, async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).send(renderAdminError('Invalid item ID'));
    return;
  }
  try {
    const item = await prisma.moderationItem.findUnique({
      where: { id: req.params.id },
      include: {
        reporter: { select: { id: true, username: true, displayName: true } },
        reviewer: { select: { id: true, username: true, displayName: true } },
      },
    });

    if (!item) { res.status(404).send(renderAdminError('Item not found')); return; }

    let target: Record<string, unknown> | null = null;
    if (item.targetType === 'CAPTURE') {
      target = await prisma.capture.findUnique({
        where: { id: item.targetId },
        select: {
          id: true, filePath: true, mimeType: true, verificationStatus: true,
          hiddenAt: true, capturedAt: true,
          profile: { select: { id: true, username: true, displayName: true } },
        },
      });
    } else {
      target = await prisma.profile.findUnique({
        where: { id: item.targetId },
        select: {
          id: true, username: true, displayName: true, role: true,
          suspendedAt: true, createdAt: true,
        },
      });
    }

    let thumbUrl: string | undefined;
    if (item.targetType === 'CAPTURE' && target) {
      const filePath = (target as Record<string, unknown>).filePath as string | undefined;
      if (filePath) {
        try { thumbUrl = await getDisplayUrl(filePath); } catch { /* non-fatal */ }
      }
    }

    sendWithCsrf(res, renderQueueDetailPage({ item, target, thumbUrl }));
  } catch (error) {
    console.error('Queue detail error:', error);
    res.status(500).send(renderAdminError('Failed to load item'));
  }
});

adminDashboardRouter.post('/queue/:id/action', dashboardAuth, async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).send(renderAdminError('Invalid item ID'));
    return;
  }
  try {
    const { id } = req.params;
    const { action } = req.body;
    const note = typeof req.body.note === 'string' ? req.body.note.substring(0, 500) : undefined;
    const ALLOWED_QUEUE_ACTIONS = ['dismiss', 'hide_capture', 'suspend_user'];
    if (!action || !ALLOWED_QUEUE_ACTIONS.includes(action)) {
      res.status(400).send(renderAdminError('Invalid action'));
      return;
    }
    const { adminUser } = res.locals as AdminLocals;

    const item = await prisma.moderationItem.findUnique({ where: { id } });
    if (!item) { res.status(404).send(renderAdminError('Item not found')); return; }
    if (item.status !== 'OPEN') { res.redirect(`/admin/queue/${id}`); return; }

    switch (action) {
      case 'dismiss':
        await prisma.moderationItem.update({
          where: { id },
          data: { status: 'DISMISSED', reviewedBy: adminUser.id, reviewedAt: new Date(), actionTaken: note ? `Dismissed: ${note}` : 'Dismissed' },
        });
        break;

      case 'hide_capture':
        if (item.targetType === 'CAPTURE') {
          await prisma.capture.update({ where: { id: item.targetId }, data: { hiddenAt: new Date() } });
        }
        await prisma.moderationItem.update({
          where: { id },
          data: { status: 'REVIEWED', reviewedBy: adminUser.id, reviewedAt: new Date(), actionTaken: note ? `Capture hidden: ${note}` : 'Capture hidden' },
        });
        break;

      case 'suspend_user': {
        const targetUserId = item.targetType === 'PROFILE'
          ? item.targetId
          : (await prisma.capture.findUnique({ where: { id: item.targetId }, select: { userId: true } }))?.userId;
        if (targetUserId) {
          await prisma.profile.update({ where: { id: targetUserId }, data: { suspendedAt: new Date() } });
          try { await supabaseAdmin.auth.admin.signOut(targetUserId, 'global'); } catch { /* best effort */ }
        }
        await prisma.moderationItem.update({
          where: { id },
          data: { status: 'REVIEWED', reviewedBy: adminUser.id, reviewedAt: new Date(), actionTaken: note ? `User suspended: ${note}` : 'User suspended' },
        });
        break;
      }
    }

    res.redirect('/admin/queue');
  } catch (error) {
    console.error('Queue action error:', error);
    res.status(500).send(renderAdminError('Action failed'));
  }
});

// ==================== Users ====================

adminDashboardRouter.get('/users', dashboardAuth, async (req, res) => {
  try {
    const { adminUser } = res.locals as AdminLocals;
    if (adminUser.role !== 'admin') {
      res.status(403).send(renderAdminError('Admin role required'));
      return;
    }

    const search = ((req.query.search as string) || '').substring(0, 256);
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = 20;

    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { username: { contains: search, mode: 'insensitive' } },
        { displayName: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      prisma.profile.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, username: true, displayName: true, role: true,
          isAnonymous: true, suspendedAt: true, deletedAt: true, createdAt: true,
          _count: { select: { captures: true } },
        },
      }),
      prisma.profile.count({ where }),
    ]);

    sendWithCsrf(res, renderUsersPage({ users, total, page, limit, search }));
  } catch (error) {
    console.error('Users page error:', error);
    res.status(500).send(renderAdminError('Failed to load users'));
  }
});

adminDashboardRouter.post('/users/:id/action', dashboardAuth, async (req, res) => {
  const { adminUser } = res.locals as AdminLocals;
  if (adminUser.role !== 'admin') {
    res.status(403).send(renderAdminError('Admin role required'));
    return;
  }
  if (!isValidUuid(req.params.id)) {
    res.status(400).send(renderAdminError('Invalid user ID'));
    return;
  }

  try {
    const { id } = req.params;
    const { action, role } = req.body;
    const ALLOWED_USER_ACTIONS = ['suspend', 'unsuspend', 'set_role'];
    if (!action || !ALLOWED_USER_ACTIONS.includes(action)) {
      res.status(400).send(renderAdminError('Invalid action'));
      return;
    }

    if (action === 'suspend') {
      await prisma.profile.update({ where: { id }, data: { suspendedAt: new Date() } });
      try { await supabaseAdmin.auth.admin.signOut(id, 'global'); } catch { /* user may not have active sessions */ }
    } else if (action === 'unsuspend') {
      await prisma.profile.update({ where: { id }, data: { suspendedAt: null } });
    } else if (action === 'set_role' && role) {
      const ALLOWED_ROLES = ['user', 'moderator', 'admin'];
      if (!ALLOWED_ROLES.includes(role)) {
        res.status(400).send(renderAdminError('Invalid role'));
        return;
      }
      if (id === adminUser.id) {
        res.redirect('/admin/users?error=cannot_change_own_role');
        return;
      }
      await prisma.profile.update({ where: { id }, data: { role } });
    }

    res.redirect('/admin/users');
  } catch (error) {
    console.error('User action error:', error);
    res.status(500).send(renderAdminError('Action failed'));
  }
});

// ==================== Captures ====================

adminDashboardRouter.get('/captures', dashboardAuth, async (req, res) => {
  try {
    const hidden = req.query.hidden as string;
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = 20;

    const where: Record<string, unknown> = {};
    if (hidden === 'true') where.hiddenAt = { not: null };
    if (hidden === 'false') where.hiddenAt = null;

    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where,
        orderBy: { uploadedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, filePath: true, mimeType: true, verificationStatus: true,
          hiddenAt: true, uploadedAt: true,
          profile: { select: { id: true, username: true, displayName: true } },
        },
      }),
      prisma.capture.count({ where }),
    ]);

    const thumbUrls = await getDisplayUrls(captures.map((c) => c.filePath));
    const capturesWithThumbs = captures.map((c, i) => ({ ...c, thumbUrl: thumbUrls[i] }));

    sendWithCsrf(res, renderCapturesPage({ captures: capturesWithThumbs, total, page, limit, hidden }));
  } catch (error) {
    console.error('Captures page error:', error);
    res.status(500).send(renderAdminError('Failed to load captures'));
  }
});

adminDashboardRouter.post('/captures/:id/action', dashboardAuth, async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).send(renderAdminError('Invalid capture ID'));
    return;
  }
  try {
    const { id } = req.params;
    const { action } = req.body;
    const ALLOWED_CAPTURE_ACTIONS = ['hide', 'unhide'];
    if (!action || !ALLOWED_CAPTURE_ACTIONS.includes(action)) {
      res.status(400).send(renderAdminError('Invalid action'));
      return;
    }

    if (action === 'hide') {
      await prisma.capture.update({ where: { id }, data: { hiddenAt: new Date() } });
    } else if (action === 'unhide') {
      await prisma.capture.update({ where: { id }, data: { hiddenAt: null } });
    }

    res.redirect('/admin/captures');
  } catch (error) {
    console.error('Capture action error:', error);
    res.status(500).send(renderAdminError('Action failed'));
  }
});

// ==================== HTML Renderers ====================

function adminStyles(): string {
  return `
    ${sharedStyles()}
    .admin-container {
      max-width: 960px;
      width: 100%;
      margin: 0 auto;
      padding: 24px 16px;
    }
    .admin-nav {
      display: flex;
      gap: 16px;
      margin-bottom: 24px;
      border-bottom: 1px solid #262626;
      padding-bottom: 12px;
      flex-wrap: wrap;
      align-items: center;
    }
    .admin-nav a {
      font-size: 13px;
      font-weight: 600;
      color: #a3a3a3;
      text-decoration: none;
      padding: 6px 12px;
      border-radius: 6px;
      transition: all 0.15s;
    }
    .admin-nav a:hover { color: #fff; background: #1f1f1f; text-decoration: none; }
    .admin-nav a.active { color: #22c55e; background: #22c55e15; }
    .admin-nav .spacer { flex: 1; }
    .admin-nav .logout {
      color: #ef4444;
      font-size: 12px;
    }
    .stat-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 12px;
      margin-bottom: 32px;
    }
    .stat-card {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 12px;
      padding: 16px;
      text-align: center;
    }
    .stat-value {
      font-size: 28px;
      font-weight: 700;
      color: #fff;
    }
    .stat-label {
      font-size: 12px;
      color: #737373;
      margin-top: 4px;
    }
    .stat-card.alert .stat-value { color: #ef4444; }
    .stat-card.success .stat-value { color: #22c55e; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid #333;
      color: #737373;
      font-weight: 600;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    td {
      padding: 10px 8px;
      border-bottom: 1px solid #1a1a1a;
      color: #d4d4d4;
      vertical-align: middle;
    }
    tr:hover td { background: #111; }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
    }
    .badge-open { background: #ef444420; color: #ef4444; }
    .badge-reviewed { background: #22c55e20; color: #22c55e; }
    .badge-dismissed { background: #52525220; color: #a3a3a3; }
    .badge-admin { background: #a855f720; color: #a855f7; }
    .badge-moderator { background: #3b82f620; color: #3b82f6; }
    .badge-user { background: #52525220; color: #a3a3a3; }
    .badge-suspended { background: #ef444420; color: #ef4444; }
    .badge-hidden { background: #f59e0b20; color: #f59e0b; }
    .badge-visible { background: #22c55e20; color: #22c55e; }
    .btn {
      display: inline-block;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      border: 1px solid #333;
      background: #171717;
      color: #d4d4d4;
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s;
    }
    .btn:hover { border-color: #22c55e; color: #22c55e; text-decoration: none; }
    .btn-danger { border-color: #ef444440; color: #ef4444; }
    .btn-danger:hover { border-color: #ef4444; background: #ef444420; }
    .btn-success { border-color: #22c55e40; color: #22c55e; }
    .btn-success:hover { border-color: #22c55e; background: #22c55e20; }
    .btn-sm { padding: 3px 8px; font-size: 11px; }
    .pagination {
      display: flex;
      gap: 8px;
      margin-top: 20px;
      justify-content: center;
    }
    .page-title {
      font-size: 22px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 20px;
    }
    .filters {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
      flex-wrap: wrap;
    }
    .search-input {
      padding: 8px 12px;
      background: #171717;
      border: 1px solid #333;
      border-radius: 8px;
      color: #fff;
      font-size: 13px;
      outline: none;
    }
    .search-input:focus { border-color: #22c55e; }
    .search-btn {
      padding: 8px 16px;
      background: #22c55e;
      color: #000;
      border: none;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .detail-card {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 16px;
    }
    .detail-row {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
      font-size: 13px;
    }
    .detail-label { color: #737373; }
    .detail-value { color: #d4d4d4; font-weight: 500; }
    .action-form {
      display: inline-block;
      margin-right: 8px;
    }
    .thumb-small {
      width: 40px;
      height: 40px;
      border-radius: 6px;
      object-fit: cover;
      background: #000;
    }
    .login-container {
      max-width: 360px;
      margin: 80px auto;
      padding: 0 16px;
    }
    .login-card {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 16px;
      padding: 32px;
    }
    .login-title {
      font-size: 20px;
      font-weight: 700;
      color: #fff;
      text-align: center;
      margin-bottom: 24px;
    }
    .form-group {
      margin-bottom: 16px;
    }
    .form-label {
      display: block;
      font-size: 12px;
      color: #737373;
      margin-bottom: 6px;
      font-weight: 600;
    }
    .form-input {
      width: 100%;
      padding: 10px 14px;
      background: #0a0a0a;
      border: 1px solid #333;
      border-radius: 8px;
      color: #fff;
      font-size: 14px;
      outline: none;
    }
    .form-input:focus { border-color: #22c55e; }
    .login-btn {
      width: 100%;
      padding: 12px;
      background: #22c55e;
      color: #000;
      border: none;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      margin-top: 8px;
    }
    .login-btn:hover { background: #16a34a; }
    .error-msg {
      background: #ef444420;
      border: 1px solid #ef444440;
      border-radius: 8px;
      padding: 10px 14px;
      font-size: 13px;
      color: #ef4444;
      margin-bottom: 16px;
      text-align: center;
    }
  `;
}

function renderAdminNav(active: string): string {
  const links = [
    { href: '/admin/dashboard', label: 'Dashboard', key: 'dashboard' },
    { href: '/admin/queue', label: 'Queue', key: 'queue' },
    { href: '/admin/users', label: 'Users', key: 'users' },
    { href: '/admin/captures', label: 'Captures', key: 'captures' },
  ];

  return `<div class="admin-nav">
    ${links.map((l) => `<a href="${l.href}" class="${l.key === active ? 'active' : ''}">${l.label}</a>`).join('')}
    <span class="spacer"></span>
    <form method="POST" action="/admin/logout" style="display:inline;"><button type="submit" class="logout" style="background:none;border:none;cursor:pointer;font:inherit;">Logout</button></form>
  </div>`;
}

function adminPage(title: string, activeNav: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} — ProveIT Admin</title>
  <style>${adminStyles()}</style>
</head>
<body>
  <nav class="nav">
    <div class="nav-inner">
      <a href="/admin/dashboard" class="nav-logo">Prove<span>IT</span> <span style="font-size:12px;color:#a855f7;margin-left:4px;">ADMIN</span></a>
      <div class="nav-links">
        <a href="/" style="font-size:12px;">Public site</a>
      </div>
    </div>
  </nav>
  <div class="admin-container">
    ${renderAdminNav(activeNav)}
    ${body}
  </div>
</body>
</html>`;
}

function renderLoginPage(error?: string, csrfToken?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Login — ProveIT Admin</title>
  <style>${adminStyles()}</style>
</head>
<body>
  <nav class="nav">
    <div class="nav-inner">
      <a href="/" class="nav-logo">Prove<span>IT</span></a>
    </div>
  </nav>
  <div class="login-container">
    <div class="login-card">
      <div class="login-title">Admin Login</div>
      ${error ? `<div class="error-msg">${escapeHtml(error)}</div>` : ''}
      <form method="POST" action="/admin/login">
        ${csrfToken ? `<input type="hidden" name="_login_csrf" value="${escapeHtml(csrfToken)}">` : ''}
        <div class="form-group">
          <label class="form-label">Email</label>
          <input type="email" name="email" class="form-input" required autocomplete="email" />
        </div>
        <div class="form-group">
          <label class="form-label">Password</label>
          <input type="password" name="password" class="form-input" required autocomplete="current-password" />
        </div>
        <button type="submit" class="login-btn">Sign In</button>
      </form>
    </div>
  </div>
</body>
</html>`;
}

interface DashboardData {
  stats: {
    openReports: number;
    reviewedReports: number;
    totalUsers: number;
    suspendedUsers: number;
    deletedUsers: number;
    totalCaptures: number;
    hiddenCaptures: number;
  };
  recentItems: Array<{
    id: string;
    targetType: string;
    reason: string;
    status: string;
    createdAt: Date;
    reporter: { username: string | null; displayName: string | null } | null;
  }>;
}

function renderDashboard(data: DashboardData): string {
  const { stats } = data;

  const recentRows = data.recentItems.map((i) => `
    <tr>
      <td><a href="/admin/queue/${i.id}" class="btn btn-sm">View</a></td>
      <td>${escapeHtml(i.targetType)}</td>
      <td>${escapeHtml(i.reason)}</td>
      <td>${escapeHtml(i.reporter?.username || i.reporter?.displayName || 'System')}</td>
      <td>${escapeHtml(formatDate(i.createdAt))}</td>
    </tr>`).join('');

  return adminPage('Dashboard', 'dashboard', `
    <h1 class="page-title">Dashboard</h1>
    <div class="stat-grid">
      <div class="stat-card ${stats.openReports > 0 ? 'alert' : ''}">
        <div class="stat-value">${stats.openReports}</div>
        <div class="stat-label">Open Reports</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${stats.reviewedReports}</div>
        <div class="stat-label">Reviewed</div>
      </div>
      <div class="stat-card success">
        <div class="stat-value">${stats.totalUsers}</div>
        <div class="stat-label">Total Users</div>
      </div>
      <div class="stat-card ${stats.suspendedUsers > 0 ? 'alert' : ''}">
        <div class="stat-value">${stats.suspendedUsers}</div>
        <div class="stat-label">Suspended</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${stats.deletedUsers}</div>
        <div class="stat-label">Deleted</div>
      </div>
      <div class="stat-card success">
        <div class="stat-value">${stats.totalCaptures}</div>
        <div class="stat-label">Total Captures</div>
      </div>
      <div class="stat-card ${stats.hiddenCaptures > 0 ? 'alert' : ''}">
        <div class="stat-value">${stats.hiddenCaptures}</div>
        <div class="stat-label">Hidden</div>
      </div>
    </div>

    ${data.recentItems.length > 0 ? `
    <h2 style="font-size:16px;font-weight:600;color:#fff;margin-bottom:12px;">Recent Open Reports</h2>
    <table>
      <thead><tr><th></th><th>Type</th><th>Reason</th><th>Reporter</th><th>Date</th></tr></thead>
      <tbody>${recentRows}</tbody>
    </table>` : '<p style="color:#737373;">No open reports.</p>'}
  `);
}

interface QueuePageData {
  items: Array<{
    id: string;
    targetType: string;
    targetId: string;
    reason: string;
    status: string;
    details: string | null;
    createdAt: Date;
    reporter: { id: string; username: string | null; displayName: string | null } | null;
    reviewer: { id: string; username: string | null; displayName: string | null } | null;
    reviewedAt: Date | null;
    actionTaken: string | null;
  }>;
  total: number;
  page: number;
  limit: number;
  status: string;
}

function renderQueuePage(data: QueuePageData): string {
  const pages = Math.ceil(data.total / data.limit);

  const statusBadge = (s: string) => {
    const cls = s === 'OPEN' ? 'badge-open' : s === 'REVIEWED' ? 'badge-reviewed' : 'badge-dismissed';
    return `<span class="badge ${cls}">${escapeHtml(s)}</span>`;
  };

  const rows = data.items.map((i) => `
    <tr>
      <td><a href="/admin/queue/${i.id}" class="btn btn-sm">View</a></td>
      <td>${statusBadge(i.status)}</td>
      <td>${escapeHtml(i.targetType)}</td>
      <td>${escapeHtml(i.reason)}</td>
      <td>${escapeHtml(i.reporter?.username || i.reporter?.displayName || 'System')}</td>
      <td>${escapeHtml(formatDate(i.createdAt))}</td>
    </tr>`).join('');

  const filterLinks = ['OPEN', 'REVIEWED', 'DISMISSED'].map((s) =>
    `<a href="/admin/queue?status=${s}" class="btn btn-sm ${s === data.status ? 'btn-success' : ''}">${s}</a>`
  ).join(' ');

  const safeStatus = encodeURIComponent(data.status);
  const paginationHtml = pages > 1 ? `<div class="pagination">
    ${data.page > 1 ? `<a href="/admin/queue?status=${safeStatus}&page=${data.page - 1}" class="btn btn-sm">&laquo; Prev</a>` : ''}
    <span style="color:#737373;font-size:12px;line-height:28px;">Page ${data.page} of ${pages}</span>
    ${data.page < pages ? `<a href="/admin/queue?status=${safeStatus}&page=${data.page + 1}" class="btn btn-sm">Next &raquo;</a>` : ''}
  </div>` : '';

  return adminPage('Queue', 'queue', `
    <h1 class="page-title">Moderation Queue</h1>
    <div class="filters">${filterLinks}</div>
    ${data.items.length > 0 ? `
    <table>
      <thead><tr><th></th><th>Status</th><th>Type</th><th>Reason</th><th>Reporter</th><th>Date</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${paginationHtml}` : '<p style="color:#737373;">No items.</p>'}
  `);
}

function renderQueueDetailPage(data: { item: Record<string, unknown>; target: Record<string, unknown> | null; thumbUrl?: string }): string {
  const item = data.item as {
    id: string; targetType: string; targetId: string; reason: string;
    details: string | null; status: string; createdAt: Date;
    actionTaken: string | null; reviewedAt: Date | null;
    reporter: { id: string; username: string | null; displayName: string | null } | null;
    reviewer: { id: string; username: string | null; displayName: string | null } | null;
  };

  const targetInfo = data.target as Record<string, unknown> | null;

  let targetHtml = '';
  if (targetInfo) {
    if (item.targetType === 'CAPTURE') {
      const mimeType = targetInfo.mimeType as string;
      const thumbUrl = data.thumbUrl || '';
      const isVideo = mimeType?.startsWith('video/');
      const captureProfile = targetInfo.profile as { id: string; username: string | null; displayName: string | null } | null;
      targetHtml = `
        <div class="detail-card">
          <h3 style="font-size:14px;font-weight:600;color:#fff;margin-bottom:12px;">Target Capture</h3>
          <div style="margin-bottom:12px;">
            ${isVideo
              ? `<video src="${escapeHtml(thumbUrl)}" controls style="max-width:100%;max-height:200px;border-radius:8px;"></video>`
              : `<img src="${escapeHtml(thumbUrl)}" style="max-width:100%;max-height:200px;border-radius:8px;" />`}
          </div>
          <div class="detail-row"><span class="detail-label">ID</span><span class="detail-value" style="font-size:11px;">${escapeHtml(item.targetId)}</span></div>
          <div class="detail-row"><span class="detail-label">Status</span><span class="detail-value">${escapeHtml(String(targetInfo.verificationStatus || ''))}</span></div>
          <div class="detail-row"><span class="detail-label">Hidden</span><span class="detail-value">${targetInfo.hiddenAt ? 'Yes' : 'No'}</span></div>
          ${captureProfile ? `<div class="detail-row"><span class="detail-label">Author</span><span class="detail-value">${escapeHtml(captureProfile.username || captureProfile.displayName || captureProfile.id)}</span></div>` : ''}
        </div>`;
    } else {
      targetHtml = `
        <div class="detail-card">
          <h3 style="font-size:14px;font-weight:600;color:#fff;margin-bottom:12px;">Target Profile</h3>
          <div class="detail-row"><span class="detail-label">Username</span><span class="detail-value">${escapeHtml(String(targetInfo.username || 'N/A'))}</span></div>
          <div class="detail-row"><span class="detail-label">Display Name</span><span class="detail-value">${escapeHtml(String(targetInfo.displayName || 'N/A'))}</span></div>
          <div class="detail-row"><span class="detail-label">Role</span><span class="detail-value">${escapeHtml(String(targetInfo.role || ''))}</span></div>
          <div class="detail-row"><span class="detail-label">Suspended</span><span class="detail-value">${targetInfo.suspendedAt ? 'Yes' : 'No'}</span></div>
        </div>`;
    }
  }

  const actionsHtml = item.status === 'OPEN' ? `
    <div class="detail-card">
      <h3 style="font-size:14px;font-weight:600;color:#fff;margin-bottom:12px;">Actions</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <form method="POST" action="/admin/queue/${item.id}/action" class="action-form">
          <input type="hidden" name="action" value="dismiss" />
          <button type="submit" class="btn">Dismiss</button>
        </form>
        ${item.targetType === 'CAPTURE' ? `
        <form method="POST" action="/admin/queue/${item.id}/action" class="action-form">
          <input type="hidden" name="action" value="hide_capture" />
          <button type="submit" class="btn btn-danger">Hide Capture</button>
        </form>` : ''}
        <form method="POST" action="/admin/queue/${item.id}/action" class="action-form">
          <input type="hidden" name="action" value="suspend_user" />
          <button type="submit" class="btn btn-danger">Suspend User</button>
        </form>
      </div>
    </div>` : '';

  return adminPage('Report Detail', 'queue', `
    <a href="/admin/queue" style="font-size:13px;color:#737373;display:block;margin-bottom:16px;">&larr; Back to queue</a>
    <h1 class="page-title">Report Detail</h1>
    <div class="detail-card">
      <div class="detail-row"><span class="detail-label">ID</span><span class="detail-value" style="font-size:11px;">${escapeHtml(item.id)}</span></div>
      <div class="detail-row"><span class="detail-label">Status</span><span class="detail-value">${escapeHtml(item.status)}</span></div>
      <div class="detail-row"><span class="detail-label">Target Type</span><span class="detail-value">${escapeHtml(item.targetType)}</span></div>
      <div class="detail-row"><span class="detail-label">Reason</span><span class="detail-value">${escapeHtml(item.reason)}</span></div>
      ${item.details ? `<div class="detail-row"><span class="detail-label">Details</span><span class="detail-value">${escapeHtml(item.details)}</span></div>` : ''}
      <div class="detail-row"><span class="detail-label">Reporter</span><span class="detail-value">${escapeHtml(item.reporter?.username || item.reporter?.displayName || 'System')}</span></div>
      <div class="detail-row"><span class="detail-label">Created</span><span class="detail-value">${escapeHtml(formatDate(item.createdAt))}</span></div>
      ${item.actionTaken ? `<div class="detail-row"><span class="detail-label">Action</span><span class="detail-value">${escapeHtml(item.actionTaken)}</span></div>` : ''}
      ${item.reviewer ? `<div class="detail-row"><span class="detail-label">Reviewed by</span><span class="detail-value">${escapeHtml(item.reviewer.username || item.reviewer.displayName || item.reviewer.id)}</span></div>` : ''}
    </div>
    ${targetHtml}
    ${actionsHtml}
  `);
}

interface UsersPageData {
  users: Array<{
    id: string; username: string | null; displayName: string | null;
    role: string; isAnonymous: boolean; suspendedAt: Date | null;
    deletedAt: Date | null; createdAt: Date; _count: { captures: number };
  }>;
  total: number;
  page: number;
  limit: number;
  search: string;
}

function renderUsersPage(data: UsersPageData): string {
  const pages = Math.ceil(data.total / data.limit);

  const roleBadge = (r: string) => {
    const cls = r === 'admin' ? 'badge-admin' : r === 'moderator' ? 'badge-moderator' : 'badge-user';
    return `<span class="badge ${cls}">${escapeHtml(r)}</span>`;
  };

  const rows = data.users.map((u) => `
    <tr>
      <td>${escapeHtml(u.username || u.displayName || u.id.substring(0, 8))}</td>
      <td>${roleBadge(u.role)}</td>
      <td>${u.deletedAt ? '<span class="badge badge-hidden">Deleted</span>' : u.suspendedAt ? '<span class="badge badge-suspended">Suspended</span>' : '<span style="color:#525252;">Active</span>'}</td>
      <td>${u._count.captures}</td>
      <td style="font-size:11px;">${escapeHtml(formatDate(u.createdAt))}</td>
      <td>
        ${u.suspendedAt
          ? `<form method="POST" action="/admin/users/${u.id}/action" class="action-form"><input type="hidden" name="action" value="unsuspend" /><button type="submit" class="btn btn-sm btn-success">Unsuspend</button></form>`
          : `<form method="POST" action="/admin/users/${u.id}/action" class="action-form"><input type="hidden" name="action" value="suspend" /><button type="submit" class="btn btn-sm btn-danger">Suspend</button></form>`
        }
        <form method="POST" action="/admin/users/${u.id}/action" class="action-form" style="display:inline-flex;gap:4px;align-items:center;">
          <input type="hidden" name="action" value="set_role" />
          <select name="role" style="background:#0a0a0a;border:1px solid #333;border-radius:4px;color:#d4d4d4;font-size:11px;padding:2px 4px;">
            <option value="user" ${u.role === 'user' ? 'selected' : ''}>user</option>
            <option value="moderator" ${u.role === 'moderator' ? 'selected' : ''}>moderator</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option>
          </select>
          <button type="submit" class="btn btn-sm">Set</button>
        </form>
      </td>
    </tr>`).join('');

  const paginationHtml = pages > 1 ? `<div class="pagination">
    ${data.page > 1 ? `<a href="/admin/users?search=${encodeURIComponent(data.search)}&page=${data.page - 1}" class="btn btn-sm">&laquo; Prev</a>` : ''}
    <span style="color:#737373;font-size:12px;line-height:28px;">Page ${data.page} of ${pages}</span>
    ${data.page < pages ? `<a href="/admin/users?search=${encodeURIComponent(data.search)}&page=${data.page + 1}" class="btn btn-sm">Next &raquo;</a>` : ''}
  </div>` : '';

  return adminPage('Users', 'users', `
    <h1 class="page-title">Users</h1>
    <div class="filters">
      <form method="GET" action="/admin/users" style="display:flex;gap:8px;">
        <input type="text" name="search" class="search-input" placeholder="Search username..." value="${escapeHtml(data.search)}" />
        <button type="submit" class="search-btn">Search</button>
      </form>
    </div>
    ${data.users.length > 0 ? `
    <table>
      <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Captures</th><th>Joined</th><th>Actions</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${paginationHtml}` : '<p style="color:#737373;">No users found.</p>'}
  `);
}

interface CapturesPageData {
  captures: Array<{
    id: string; filePath: string; mimeType: string;
    verificationStatus: string; hiddenAt: Date | null; uploadedAt: Date;
    thumbUrl: string;
    profile: { id: string; username: string | null; displayName: string | null } | null;
  }>;
  total: number;
  page: number;
  limit: number;
  hidden?: string;
}

function renderCapturesPage(data: CapturesPageData): string {
  const pages = Math.ceil(data.total / data.limit);

  const rows = data.captures.map((c) => {
    const thumbUrl = c.thumbUrl;
    const isVideo = c.mimeType.startsWith('video/');

    return `
    <tr>
      <td>
        ${isVideo
          ? `<video src="${escapeHtml(thumbUrl)}" class="thumb-small" muted preload="metadata"></video>`
          : `<img src="${escapeHtml(thumbUrl)}" class="thumb-small" />`}
      </td>
      <td style="font-size:11px;">${escapeHtml(c.id.substring(0, 8))}...</td>
      <td>${c.profile ? escapeHtml(c.profile.username || c.profile.displayName || c.profile.id.substring(0, 8)) : '<span style="color:#525252;">Deleted</span>'}</td>
      <td>${escapeHtml(c.verificationStatus)}</td>
      <td>${c.hiddenAt ? '<span class="badge badge-hidden">Hidden</span>' : '<span class="badge badge-visible">Visible</span>'}</td>
      <td>
        ${c.hiddenAt
          ? `<form method="POST" action="/admin/captures/${c.id}/action" class="action-form"><input type="hidden" name="action" value="unhide" /><button type="submit" class="btn btn-sm btn-success">Unhide</button></form>`
          : `<form method="POST" action="/admin/captures/${c.id}/action" class="action-form"><input type="hidden" name="action" value="hide" /><button type="submit" class="btn btn-sm btn-danger">Hide</button></form>`
        }
        <a href="/verify/${c.id}" class="btn btn-sm" target="_blank">View</a>
      </td>
    </tr>`;
  }).join('');

  const filterLinks = [
    { label: 'All', val: '' },
    { label: 'Visible', val: 'false' },
    { label: 'Hidden', val: 'true' },
  ].map((f) =>
    `<a href="/admin/captures${f.val ? '?hidden=' + f.val : ''}" class="btn btn-sm ${(data.hidden || '') === f.val ? 'btn-success' : ''}">${f.label}</a>`
  ).join(' ');

  const safeHidden = encodeURIComponent(data.hidden || '');
  const paginationHtml = pages > 1 ? `<div class="pagination">
    ${data.page > 1 ? `<a href="/admin/captures?hidden=${safeHidden}&page=${data.page - 1}" class="btn btn-sm">&laquo; Prev</a>` : ''}
    <span style="color:#737373;font-size:12px;line-height:28px;">Page ${data.page} of ${pages}</span>
    ${data.page < pages ? `<a href="/admin/captures?hidden=${safeHidden}&page=${data.page + 1}" class="btn btn-sm">Next &raquo;</a>` : ''}
  </div>` : '';

  return adminPage('Captures', 'captures', `
    <h1 class="page-title">Captures</h1>
    <div class="filters">${filterLinks}</div>
    ${data.captures.length > 0 ? `
    <table>
      <thead><tr><th></th><th>ID</th><th>Author</th><th>Status</th><th>Visibility</th><th>Actions</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${paginationHtml}` : '<p style="color:#737373;">No captures found.</p>'}
  `);
}

function renderAdminError(message: string): string {
  return adminPage('Error', '', `
    <div style="text-align:center;padding:60px 0;">
      <h1 style="font-size:22px;font-weight:700;color:#fff;margin-bottom:8px;">Error</h1>
      <p style="font-size:14px;color:#737373;margin-bottom:24px;">${escapeHtml(message)}</p>
      <a href="/admin/dashboard" class="btn">Back to Dashboard</a>
    </div>
  `);
}
