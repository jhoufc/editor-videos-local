/** Nome do arquivo sem diretórios; funciona para separadores Windows e POSIX. */
export function fileNameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] ?? filePath;
}
