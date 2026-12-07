import { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/database.ts';
import { generateId, hashPassword, signSessionToken, verifyPassword, verifySessionToken } from '../security/crypto.ts';
import { WorkspaceRole } from '../../shared/types.ts';

export interface AuthContext {
  userId: string;
  email: string;
  fullName: string;
  workspaceId: string;
  role: WorkspaceRole;
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4,
};

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }

  const db = getDb();
  const member = db
    .prepare(
      `SELECT u.id as userId, u.email, u.full_name as fullName, wm.workspace_id as workspaceId, wm.role
       FROM users u
       JOIN workspace_members wm ON wm.user_id = u.id
       WHERE u.id = ? AND wm.workspace_id = ?`
    )
    .get(payload.userId, payload.workspaceId) as AuthContext | undefined;

  if (!member) {
    res.status(401).json({ error: 'Workspace membership not found' });
    return;
  }

  req.auth = member;
  next();
}

export function requireRole(minRole: WorkspaceRole) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (ROLE_WEIGHT[req.auth.role] < ROLE_WEIGHT[minRole]) {
      res.status(403).json({ error: `Requires ${minRole} role or higher` });
      return;
    }
    next();
  };
}

export function assertPageInWorkspace(workspaceId: string, pageId: string) {
  const db = getDb();
  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(pageId, workspaceId) as Record<string, any> | undefined;
  if (!page) {
    throw new Error('Page not found in active workspace');
  }
  return page;
}

export function getBootstrapStatus() {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  return {
    needsBootstrap: row.count === 0,
    envPasscodeConfigured: envPasscodeSet,
  };
}

export function bootstrapFirstAdmin(params: {
  email: string;
  fullName: string;
  password: string;
  workspaceName: string;
  timezone?: string;
}) {
  const db = getDb();
  const existingCount = (db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number }).count;
  if (existingCount > 0) {
    throw new Error('Workspace has already been claimed. Please sign in.');
  }

  const email = params.email.trim().toLowerCase();
  if (!email.includes('@') || params.password.length < 8) {
    throw new Error('Valid email and password (minimum 8 characters) are required');
  }

  const userId = generateId('usr');
  const workspaceId = generateId('wks');
  const memberId = generateId('mem');
  const prefId = generateId('prf');
  const slug =
    params.workspaceName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') +
    '-' +
    userId.slice(-4);

  const passwordHash = hashPassword(params.password);
  const sandboxDefault = process.env.SANDBOX_MODE === 'false' ? 0 : 1;

  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO users (id, email, full_name, password_hash, avatar_url, is_platform_admin)
       VALUES (?, ?, ?, ?, ?, 1)`
    ).run(
      userId,
      email,
      params.fullName.trim() || 'Workspace Owner',
      passwordHash,
      '/src/assets/images/operator_avatar_1796622167210.jpg'
    );

    db.prepare(
      `INSERT INTO workspaces (id, name, slug, timezone, sandbox_mode, gemini_model)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      workspaceId,
      params.workspaceName.trim() || 'Meridian Command',
      slug,
      params.timezone || 'America/Los_Angeles',
      sandboxDefault,
      'gemini-4-hydrogen'
    );

    db.prepare(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role)
       VALUES (?, ?, ?, 'owner')`
    ).run(memberId, workspaceId, userId);

    db.prepare(
      `INSERT INTO system_controls (workspace_id) VALUES (?)`
    ).run(workspaceId);

    db.prepare(
      `INSERT INTO notification_preferences (id, workspace_id, user_id) VALUES (?, ?, ?)`
    ).run(prefId, workspaceId, userId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const token = signSessionToken({
    userId,
    email,
    workspaceId,
    role: 'owner',
  });

  return {
    token,
    user: {
      id: userId,
      email,
      fullName: params.fullName.trim() || 'Workspace Owner',
      avatarUrl: '/src/assets/images/operator_avatar_1796622167210.jpg',
    },
    workspace: {
      id: workspaceId,
      name: params.workspaceName.trim() || 'Meridian Command',
      role: 'owner' as WorkspaceRole,
    },
  };
}

export function loginWithCredentials(emailInput: string, passwordInput: string) {
  const db = getDb();
  const email = emailInput.trim().toLowerCase();

  const user = db
    .prepare('SELECT id, email, full_name as fullName, password_hash as passwordHash, avatar_url as avatarUrl, is_platform_admin as isPlatformAdmin FROM users WHERE email = ?')
    .get(email) as
    | {
        id: string;
        email: string;
        fullName: string;
        passwordHash: string;
        avatarUrl: string | null;
        isPlatformAdmin: number;
      }
    | undefined;

  if (!user) {
    throw new Error('Invalid email or password');
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const envOverrideValid = Boolean(envPasscode && user.isPlatformAdmin === 1 && passwordInput === envPasscode);
  const hashValid = verifyPassword(passwordInput, user.passwordHash);

  if (!envOverrideValid && !hashValid) {
    throw new Error('Invalid email or password');
  }

  const membership = db
    .prepare(
      `SELECT wm.workspace_id as workspaceId, wm.role, w.name as workspaceName
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = ?
       ORDER BY wm.created_at ASC
       LIMIT 1`
    )
    .get(user.id) as { workspaceId: string; role: WorkspaceRole; workspaceName: string } | undefined;

  if (!membership) {
    throw new Error('No workspace access assigned to this user');
  }

  const token = signSessionToken({
    userId: user.id,
    email: user.email,
    workspaceId: membership.workspaceId,
    role: membership.role,
  });

  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
    },
    workspace: {
      id: membership.workspaceId,
      name: membership.workspaceName,
      role: membership.role,
    },
  };
}
