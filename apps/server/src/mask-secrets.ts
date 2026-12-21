const mask = "[hidden]";
const minSecretLength = 8;
const secretName = /KEY|TOKEN|SECRET|PASSWORD/i;
const bearerToken = /\b(Bearer\s+)[\w.~+/=-]{16,}/gi;
const knownTokenFormats = [
  /\bsk-[\w-]{16,}/g,
  /\bgh[a-z]_\w{20,}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bxox[a-z]-[\w-]{10,}/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
];

export function maskSecrets(text: string, env: Record<string, string | undefined>): string {
  const withoutValues = secretValues(env).reduce((masked, value) => masked.replaceAll(value, mask), text);
  const withoutBearer = withoutValues.replace(bearerToken, `$1${mask}`);
  return knownTokenFormats.reduce((masked, format) => masked.replace(format, mask), withoutBearer);
}

function secretValues(env: Record<string, string | undefined>): string[] {
  return Object.entries(env)
    .filter(([name]) => secretName.test(name))
    .map(([, value]) => value?.trim() ?? "")
    .filter((value) => value.length >= minSecretLength)
    .sort((a, b) => b.length - a.length);
}
