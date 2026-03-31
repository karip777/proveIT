import { Router, Request } from 'express';
import { renderBrowserUploadPage } from './page';
import { resolveApiBaseUrl } from './apiBase';
import { webappAuthRouter } from './auth';

export const webappRouter = Router();

const mobileUploadUserAgentRegex = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Phone|Tablet|Silk|Kindle/i;

function shouldRenderMobileUploadExperience(req: Request): boolean {
  const userAgent = req.get('user-agent') || '';
  return mobileUploadUserAgentRegex.test(userAgent);
}

webappRouter.get('/app/upload', (req, res) => {
  if (!shouldRenderMobileUploadExperience(req)) {
    res.redirect(302, '/');
    return;
  }

  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  );

  const queryOverride = typeof req.query.api_base_url_override === 'string'
    ? req.query.api_base_url_override
    : undefined;
  const requestOrigin = `${req.protocol}://${req.get('host') || ''}`;
  const initialApiBaseUrl = resolveApiBaseUrl(queryOverride, requestOrigin);

  res.send(renderBrowserUploadPage({
    cspNonce: res.locals.cspNonce,
    initialApiBaseUrl,
  }));
});

webappRouter.use('/app/auth', webappAuthRouter);
