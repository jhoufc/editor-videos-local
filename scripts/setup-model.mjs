// Prepara os modelos de IA em `models/` (D-090, D-094). Roda no `npm install` e com
// `npm run setup:model`. É etapa de instalação: o aplicativo em si continua sem código de rede.
// Só aceita arquivos com o SHA-256 fixado e nunca faz a instalação falhar: sem rede, o editor
// funciona normalmente e os modelos podem ser instalados depois.
// Pular: defina CLARO_SKIP_MODEL=1.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const MODELS = [
  {
    file: 'rvm_mobilenetv3_fp32.onnx',
    label: 'remoção de fundo (15 MB)',
    url: 'https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx',
    sha256: '88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828',
  },
  {
    file: 'ggml-small.bin',
    label: 'transcrição de fala (488 MB)',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
  },
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'models');

async function sha256File(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

const warn = (model, text) => {
  console.warn(`[modelo] ${model.label}: ${text}`);
  console.warn('[modelo] Tente depois com: npm run setup:model');
};

async function install(model) {
  const target = path.join(dir, model.file);
  if ((await stat(target).catch(() => null)) && (await sha256File(target)) === model.sha256) {
    console.log(`[modelo] ${model.label}: já instalado.`);
    return;
  }
  console.log(`[modelo] Baixando ${model.file}, ${model.label}…`);
  const temp = `${target}.tmp`;
  try {
    const response = await fetch(model.url, { signal: AbortSignal.timeout(20 * 60_000) });
    if (!response.ok || !response.body) {
      return warn(model, `download recusado (HTTP ${response.status}).`);
    }
    await mkdir(dir, { recursive: true });
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
    if ((await sha256File(temp)) !== model.sha256) {
      return warn(model, 'arquivo diferente do esperado (SHA-256). Nada foi instalado.');
    }
    await rm(target, { force: true });
    await rename(temp, target);
    console.log(`[modelo] ${model.label}: instalado e conferido.`);
  } catch (error) {
    warn(model, `não foi possível baixar agora (${error.name}).`);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

if (process.env.CLARO_SKIP_MODEL !== '1') {
  for (const model of MODELS) await install(model);
}
