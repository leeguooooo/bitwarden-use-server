// Only copied into the disposable debug probe. No server access or real account.
export function endpoint(input) {
  if (input !== 'https://probe.invalid') throw Error()
  return input
}

export class Vault {
  async unlock(email, password) {
    if (email !== 'tester@example.invalid' || password !== 'synthetic') throw Error()
  }
  async list() {
    const uri = decodeURIComponent(location.hash.replace(/^#(otp:)?/, ''))
    return [true, false].map(valid => ({
      type: 1,
      name: valid ? 'Test account' : 'Wrong certificate',
      login: {
        username: valid ? 'fixture' : 'decoy',
        password: valid ? 'sample-only-764' : 'wrong',
        totp: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
        uris: [{ uri: valid ? uri : uri.slice(0, -64) + '0'.repeat(64), match: 1 }],
      },
    }))
  }
  async lock() {}
}
