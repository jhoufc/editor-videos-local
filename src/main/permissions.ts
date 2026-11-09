/**
 * Permissões de navegador concedidas ao renderer. O app é offline e nega todas, exceto
 * `fullscreen`, exigida pela Fullscreen API do monitor (CARTA 005.3, D-075). Lista fechada:
 * câmera, microfone, geolocalização, notificações e demais continuam negadas.
 */
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['fullscreen']);

export const isPermissionAllowed = (permission: string) => ALLOWED_PERMISSIONS.has(permission);
