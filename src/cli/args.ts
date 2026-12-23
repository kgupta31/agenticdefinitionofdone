// A tiny, strict argument parser: unknown flags are errors with a hint, never silently ignored.

export type FlagSpec = Record<string, 'boolean' | 'string' | 'number'>;
export type Parsed = { command: string | null; flags: Record<string, string | number | boolean>; rest: string[] };

export class UsageError extends Error {}

export function parseArgs(argv: string[], commands: string[], spec: FlagSpec): Parsed {
  const flags: Parsed['flags'] = {};
  const rest: string[] = [];
  let command: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const [name, inline] = a.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
      const type = spec[name];
      if (!type) {
        const close = Object.keys(spec).find((k) => k.startsWith(name.slice(0, 3)));
        throw new UsageError(`Unknown option --${name}.${close ? ` Did you mean --${close}?` : ''} Run "agenticdone --help" to see all options.`);
      }
      if (type === 'boolean') {
        if (inline !== undefined) throw new UsageError(`--${name} does not take a value.`);
        flags[name] = true;
        continue;
      }
      const value = inline ?? argv[++i];
      if (value === undefined || (inline === undefined && value.startsWith('--'))) throw new UsageError(`--${name} needs a value, for example --${name} ${type === 'number' ? '30' : 'PATH'}.`);
      if (type === 'number') {
        const n = Number(value);
        if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${name} must be a whole number above 0 (got "${value}").`);
        flags[name] = n;
      } else flags[name] = value;
    } else if (a === '-h') flags.help = true;
    else if (a === '-v') flags.version = true;
    else if (!command && commands.includes(a)) command = a;
    else if (!command && rest.length === 0 && !a.startsWith('-')) {
      throw new UsageError(`Unknown command "${a}". Commands: ${commands.join(', ')}.`);
    } else rest.push(a);
  }
  return { command, flags, rest };
}
