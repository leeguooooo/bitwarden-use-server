import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))

// The folder that holds .local/cloud, with the only copy of the deployment keys.
// A package manager deletes the program folder on upgrade, so packaged builds keep
// the keys in the user's own folder, the one install.sh has always linked to.
// A source checkout, or a package that already has keys beside it, stays as it is.
export function dataDir(program = root, home = homedir()) {
  if (existsSync(join(program, '.local', 'cloud')) || !existsSync(join(program, 'RELEASE'))) return program
  return join(home, '.local', 'share', 'keytomo')
}
