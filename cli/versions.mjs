import { CliError } from './language.mjs'
export function versionArgs(args) {
  const [verb, id, version] = args
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return false
  if (verb === 'restore') return (args.length === 3 || (args.length === 4 && args[3] === '--with-folder')) && /^[a-f0-9]{32}$/.test(version)
  return args.length === 2 && ['list', 'enable', 'disable'].includes(verb)
}
export async function versionCommand(args, vault, { t, safe, ask }) {
  if (!versionArgs(args)) throw new CliError(t('invalid'))
  const [verb, id, revision] = args
  const item = (await vault.list()).find(i => i.id === id)
  if (!item) throw new CliError(t('invalid'))
  const state = await vault.versions(item)
  if (verb === 'list') {
    console.error(t(state.enabled ? 'enabled' : 'disabled'))
    for (const row of state.data) console.log(safe(row.id), safe(row.savedAt))
    return
  }
  console.error(id, safe(item.name))
  if (verb === 'restore') {
    const selected = state.data.find(row => row.id === revision)
    if (!selected || !state.enabled) throw new CliError(t('invalid'))
    console.error(safe(selected.id), safe(selected.savedAt))
    let destination
    if (args[3] === '--with-folder') {
      destination = (await vault.readVersion(item,revision)).folderId
      if (destination === null) console.error(t('versionUnfiled'))
      else {
        const folder = (await vault.storage().folders()).find(row => row.id === destination)
        if (!folder) throw new CliError(t('versionFolderMissing'))
        console.error(t('folder'), safe(folder.name), safe(folder.id))
      }
    }
    if (await ask(t(destination === undefined ? 'versionRestore' : 'versionMove')) !== 'restore')
      throw new CliError(t('cancel'))
    await vault.restoreVersion(item,revision,destination)
  } else {
    const enable = verb === 'enable'
    if (state.enabled === enable) throw new CliError(t('invalid'))
    if (await ask(t(enable ? 'versionEnable' : 'versionDisable')) !== verb) throw new CliError(t('cancel'))
    await vault.versionTracking(item,enable)
  }
  console.log(t('versionDone'))
}
