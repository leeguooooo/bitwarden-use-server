import { generatePassword } from '../ui/generate.js'
import { CliError } from './language.mjs'

const flags = new Map([
  ['--words', ['mode', 'words']],
  ['--pin', ['mode', 'pin']],
  ['--no-lower', ['lower', false]],
  ['--no-upper', ['upper', false]],
  ['--no-digits', ['digits', false]],
  ['--no-symbols', ['symbols', false]],
  ['--avoid-ambiguous', ['avoidAmbiguous', true]],
  ['--extended-symbols', ['extendedSymbols', true]],
])

export function generateHelp(t) {
  return [
    '  generate [--length N] [--no-lower] [--no-upper] [--no-digits] [--no-symbols]',
    '           [--avoid-ambiguous] [--extended-symbols]',
    '  generate --pin [--length N]',
    '  generate --words [--length N]',
    t('generateWords'),
    t('generateRules'),
    t('generateOutput'),
  ].join('\n')
}

export function generateCommand(args, t) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return generateHelp(t)
  const fail = () => {
    throw new CliError(t('generateInvalid'))
  }
  const options = {}
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--length') {
      if (Object.hasOwn(options, 'length') || !/^[1-9]\d{0,2}$/.test(args[++i])) fail()
      options.length = Number(args[i])
      continue
    }
    if (!flags.has(arg)) fail()
    const [key, value] = flags.get(arg)
    if (Object.hasOwn(options, key)) fail()
    options[key] = value
  }
  try {
    return generatePassword(options)
  } catch (e) {
    if (e instanceof RangeError) fail()
    throw e
  }
}
