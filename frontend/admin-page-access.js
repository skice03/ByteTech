const adminPath = /^\/+admin(?:\/|$)/i;

function isAdminPage(url) {
  const path = (url ?? '').split('?', 1)[0].replaceAll('\\', '/');
  if (adminPath.test(path)) return true;
  try {
    const decoded = decodeURIComponent(path).replaceAll('\\', '/');
    return adminPath.test(new URL('http://localhost' + decoded).pathname);
  } catch {
    return false;
  }
}

export function adminPageAccess() {
  function protectAdminPages(server) {
    const apiBase = server.config.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';
    const sessionUrl = apiBase.replace(/\/+$/, '') + '/admin/session';
    server.middlewares.use(async (req, res, next) => {
      if (!isAdminPage(req.url)) return next();
      res.setHeader('Cache-Control', 'no-store');
      let status = 503;
      try {
        const session = await fetch(sessionUrl, {
          headers: { cookie: req.headers.cookie ?? '' },
          redirect: 'error',
          signal: AbortSignal.timeout(3000)
        });
        if (session.status === 401 || session.status === 403) status = session.status;
        if (session.ok && (await session.json()).user?.role === 'admin') return next();
      } catch {
        // Serve no administration page if its session cannot be verified.
      }
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end({
        401: 'Login required.',
        403: 'Administrator access required.',
        503: 'Could not verify access to the administration area.'
      }[status]);
    });
  }
  return {
    name: 'bytetech-admin-page-access',
    configureServer: protectAdminPages,
    configurePreviewServer: protectAdminPages
  };
}
