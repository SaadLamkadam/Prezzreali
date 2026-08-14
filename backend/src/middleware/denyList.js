/**
 * Sensitive path deny-list.
 *
 * Even though our static asset layer is served by a CDN in production, defense
 * in depth: the API server should refuse to acknowledge that VCS folders,
 * dependency manifests, env files, or build configs exist. This blocks
 * mass-scanners that fingerprint sites by probing /.git/config,
 * /package.json, /.env, etc. — which is how the user reproduced the
 * exposure on the local Vite dev server.
 *
 * 404 (not 403) is intentional: a 403 confirms the path exists.
 */

// Patterns are matched against the lowercase URL path. Use anchored or
// boundary-style patterns to avoid blocking legitimate `/api/...` routes that
// happen to contain a substring like ".env".
const DENY_PATTERNS = [
  // Version control folders/files
  /^\/\.git(\/|$)/,
  /^\/\.svn(\/|$)/,
  /^\/\.hg(\/|$)/,
  /^\/\.bzr(\/|$)/,
  /^\/cvs(\/|$)/,

  // Environment / secret files
  /^\/\.env(\.|$)/,
  /^\/\.env$/,
  /^\/\.npmrc$/,
  /^\/\.yarnrc$/,
  /^\/\.htaccess$/,
  /^\/\.htpasswd$/,
  /^\/\.netrc$/,
  /^\/\.aws(\/|$)/,
  /^\/\.ssh(\/|$)/,

  // Dependency manifests / lockfiles
  /^\/package\.json$/,
  /^\/package-lock\.json$/,
  /^\/yarn\.lock$/,
  /^\/pnpm-lock\.yaml$/,
  /^\/composer\.json$/,
  /^\/composer\.lock$/,
  /^\/gemfile(\.lock)?$/,
  /^\/poetry\.lock$/,
  /^\/pipfile(\.lock)?$/,
  /^\/cargo\.lock$/,
  /^\/go\.sum$/,
  /^\/go\.mod$/,

  // Build / config files that often leak internal layout
  /^\/tsconfig.*\.json$/,
  /^\/vite\.config\.(t|j)s$/,
  /^\/webpack\.config\.(t|j)s$/,
  /^\/dockerfile$/,
  /^\/docker-compose.*$/,
  /^\/\.dockerignore$/,
  /^\/\.gitignore$/,
  /^\/\.gitattributes$/,
  /^\/\.editorconfig$/,
  /^\/\.eslintrc.*$/,
  /^\/\.prettierrc.*$/,

  // OS / editor cruft
  /^\/\.ds_store$/,
  /^\/\.vscode(\/|$)/,
  /^\/\.idea(\/|$)/,

  // Backup / dump artefacts
  /\.(bak|swp|swo|orig|backup)$/,
  /\.sql$/,
  /\.sqlite3?$/,
  /\.dump$/,

  // Private key material — these should never live on disk on a web host but
  // belt-and-braces.
  /\.(pem|key|cer|crt|p12|pfx)$/,
];

export function denyListMiddleware(req, res, next) {
  const path = (req.path || '').toLowerCase();
  for (const pattern of DENY_PATTERNS) {
    if (pattern.test(path)) {
      // Treat as not-found instead of forbidden to avoid confirming the path
      // exists. Don't log the body or query — log only the path so a flood of
      // scan traffic doesn't fill the log volume.
      res.status(404).json({ error: 'Not Found' });
      return;
    }
  }
  next();
}

// Exported for unit tests so we can prove the patterns reject the user's
// exact reproductions and don't accidentally block real API routes.
export const _DENY_PATTERNS = DENY_PATTERNS;
