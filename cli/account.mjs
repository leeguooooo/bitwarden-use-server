import { CliError } from './language.mjs'

async function code(ask, t, key) {
  const value = (await ask(t(key), true)).trim()
  if (!/^(?:\d{6}|[a-f\d]{32})$/i.test(value)) throw new CliError(t('invalidCode'))
  return value
}

export async function login(vault, email, pass, ask, t) {
  try {
    await vault.unlock(email, pass)
  } catch (error) {
    if (error.code !== 'MFA_REQUIRED') throw error
    await vault.unlock(email, pass, await code(ask, t, 'otp'))
  }
}

export async function account(cmd, vault, pass, ask, t) {
  const info = await vault.security()
  if (cmd === 'security')
    return t(
      'security',
      t(info.twoFactorEnabled ? 'enabled' : 'disabled'),
      info.sessions,
      info.recoveryCodesRemaining,
    )
  if (cmd === 'reset-access') {
    if (!info.canResetAccess) throw new CliError(t('invalid'))
    if (await ask(t('resetAccess')) !== 'RESET') throw new CliError(t('cancel'))
    const otp = info.twoFactorEnabled ? await code(ask, t, 'fresh') : ''
    if (info.twoFactorEnabled && !/^\d{6}$/.test(otp)) throw new CliError(t('invalidCode'))
    await vault.resetAccess(pass, 'RESET', otp)
    return t('accessReset')
  }
  const change = cmd === 'change-password'
  if (!change && cmd !== 'revoke-sessions') throw new CliError(t('invalid'))
  let next
  if (change) {
    next = await ask(t('newPassword'), true)
    if (next.trim().length < 14 || next === pass) throw new CliError(t('invalidPassword'))
    if (next !== (await ask(t('confirmPassword'), true))) throw new CliError(t('mismatch'))
  }
  const action = change ? 'change' : 'revoke'
  if ((await ask(t(action))) !== action) throw new CliError(t('cancel'))
  const otp = info.twoFactorEnabled ? await code(ask, t, 'fresh') : ''
  if (change) await vault.changePassword(pass, next, otp)
  else await vault.revokeSessions(pass, otp)
  return t(change ? 'changed' : 'revoked')
}
