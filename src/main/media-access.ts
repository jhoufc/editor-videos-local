import { randomBytes } from 'node:crypto';
import { pathKey } from './files';

/**
 * Caminhos de mídia autorizados nesta sessão: escolhidos no diálogo nativo ou
 * presentes (e existentes) em um projeto aberto. Cada caminho recebe um token
 * opaco de 128 bits usado nas URLs `claro-media://`, para que o renderer nunca
 * peça arquivos por caminho (D-017).
 */
export class MediaAccess {
  private readonly tokensByKey = new Map<string, string>();
  private readonly pathsByToken = new Map<string, string>();

  constructor(private readonly platform: NodeJS.Platform = process.platform) {}

  grant(filePath: string): string {
    const key = pathKey(filePath, this.platform);
    const existing = this.tokensByKey.get(key);
    if (existing) return existing;
    const token = randomBytes(16).toString('hex');
    this.tokensByKey.set(key, token);
    this.pathsByToken.set(token, filePath);
    return token;
  }

  has(filePath: string): boolean {
    return this.tokensByKey.has(pathKey(filePath, this.platform));
  }

  /** Token de um caminho já autorizado; nunca concede acesso novo. */
  tokenFor(filePath: string): string | undefined {
    return this.tokensByKey.get(pathKey(filePath, this.platform));
  }

  pathForToken(token: string): string | undefined {
    return this.pathsByToken.get(token);
  }
}
