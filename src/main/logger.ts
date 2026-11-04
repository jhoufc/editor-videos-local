/**
 * Log local estruturado. Recebe apenas códigos e valores não sensíveis:
 * nunca caminhos completos, conteúdo de mídia ou segredos.
 */
export function log(
  level: 'info' | 'warn' | 'error',
  event: string,
  data: Record<string, string | number | boolean> = {},
): void {
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...data });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}
